/* Audio playback for the Blood player: a non-blocking ALSA stream (served by PipeWire on most
 * desktops). Blood's `audio` package is DSP only, so device output needs this binding. */
#include <alsa/asoundlib.h>
#include <stddef.h>
#include <stdint.h>

static struct {
    snd_pcm_t *pcm;
    uint64_t underruns;
    uint64_t dropped_frames;
} out;

/* Opens the default device for interleaved stereo S16. Returns 0 or a negative ALSA error. */
int32_t gl_audio_out_open(uint32_t sample_rate, uint32_t latency_us) {
    if (out.pcm) return -EBUSY;
    int result = snd_pcm_open(&out.pcm, "default", SND_PCM_STREAM_PLAYBACK, SND_PCM_NONBLOCK);
    if (result < 0) {
        out.pcm = NULL;
        return result;
    }
    result = snd_pcm_set_params(out.pcm, SND_PCM_FORMAT_S16, SND_PCM_ACCESS_RW_INTERLEAVED, 2,
                                sample_rate, 1, latency_us);
    if (result < 0) {
        snd_pcm_close(out.pcm);
        out.pcm = NULL;
        return result;
    }
    out.underruns = 0;
    out.dropped_frames = 0;
    return 0;
}

/* Fills half the buffer with silence so playback has slack in both directions. */
static void prefill(void) {
    static const int16_t silence[512 * 2];
    snd_pcm_uframes_t buffer_size = 0, period_size = 0;
    if (snd_pcm_get_params(out.pcm, &buffer_size, &period_size) < 0) return;
    for (snd_pcm_uframes_t left = buffer_size / 2; left > 0;) {
        snd_pcm_uframes_t chunk = left < 512 ? left : 512;
        snd_pcm_sframes_t written = snd_pcm_writei(out.pcm, silence, chunk);
        if (written <= 0) return;
        left -= (snd_pcm_uframes_t)written;
    }
}

/* Queues interleaved stereo samples without blocking. What does not fit is dropped and counted. */
void gl_audio_out_write(const int16_t *samples, size_t count) {
    if (!out.pcm) return;
    if (snd_pcm_state(out.pcm) == SND_PCM_STATE_XRUN) {
        out.underruns++;
        snd_pcm_prepare(out.pcm);
    }
    if (snd_pcm_state(out.pcm) == SND_PCM_STATE_PREPARED) {
        prefill();
        snd_pcm_start(out.pcm);
    }
    size_t frames = count / 2;
    while (frames > 0) {
        snd_pcm_sframes_t written = snd_pcm_writei(out.pcm, samples, frames);
        if (written <= 0) break;
        samples += written * 2;
        frames -= (size_t)written;
    }
    out.dropped_frames += frames;
}

/* Frames queued but not yet heard. */
uint32_t gl_audio_out_delay(void) {
    snd_pcm_sframes_t delay = 0;
    if (!out.pcm || snd_pcm_delay(out.pcm, &delay) < 0 || delay < 0) return 0;
    return (uint32_t)delay;
}

uint64_t gl_audio_out_underruns(void) { return out.underruns; }
uint64_t gl_audio_out_dropped(void) { return out.dropped_frames; }

void gl_audio_out_close(void) {
    if (!out.pcm) return;
    snd_pcm_close(out.pcm);
    out.pcm = NULL;
}
