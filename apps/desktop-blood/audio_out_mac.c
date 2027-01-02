/* Audio playback for the Blood player on macOS: the default output unit, fed from a ring that the
 * emulation loop fills without blocking, through a unit that can play it slightly faster or slower. The same functions as the ALSA output in `audio_out.c`. */
#include <AudioToolbox/AudioToolbox.h>
#include <CoreAudio/CoreAudio.h>
#include <errno.h>
#include <stdatomic.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

/* A power of two, in stereo frames; the latency asked for bounds how much of it is used. */
#define RING_FRAMES 65536u

static struct {
    AudioUnit unit;
    AudioUnit speed;
    uint32_t capacity;
    uint32_t device_frames;
    /* Total frames ever written and read; only their difference matters. */
    _Atomic uint64_t written;
    _Atomic uint64_t read;
    _Atomic uint64_t underruns;
    /* Set once the ring has run dry, until the writer has refilled it. */
    _Atomic int dry;
    uint64_t dropped_frames;
    int16_t ring[RING_FRAMES * 2];
} out;

static OSStatus render(void *context, AudioUnitRenderActionFlags *flags, const AudioTimeStamp *time,
                       UInt32 bus, UInt32 frames, AudioBufferList *buffers) {
    (void)context; (void)flags; (void)time; (void)bus;
    float *left = buffers->mBuffers[0].mData, *right = buffers->mBuffers[1].mData;
    uint64_t read = atomic_load_explicit(&out.read, memory_order_relaxed);
    uint64_t ready = atomic_load_explicit(&out.written, memory_order_acquire) - read;
    uint32_t count = 0;
    if (!atomic_load_explicit(&out.dry, memory_order_acquire)) {
        count = ready < frames ? (uint32_t)ready : frames;
        for (uint32_t i = 0; i < count; i++) {
            uint64_t at = (read + i) % RING_FRAMES * 2;
            left[i] = out.ring[at] / 32768.0f;
            right[i] = out.ring[at + 1] / 32768.0f;
        }
        atomic_store_explicit(&out.read, read + count, memory_order_release);
        if (count < frames) {
            atomic_fetch_add_explicit(&out.underruns, 1, memory_order_relaxed);
            atomic_store_explicit(&out.dry, 1, memory_order_release);
        }
    }
    memset(left + count, 0, (frames - count) * sizeof(float));
    memset(right + count, 0, (frames - count) * sizeof(float));
    return noErr;
}

static OSStatus new_unit(OSType type, OSType subtype, AudioUnit *unit) {
    AudioComponentDescription wanted = {
        .componentType = type, .componentSubType = subtype, .componentManufacturer = kAudioUnitManufacturer_Apple,
    };
    AudioComponent component = AudioComponentFindNext(NULL, &wanted);
    return component ? AudioComponentInstanceNew(component, unit) : -ENODEV;
}

static void dispose(void) {
    if (out.unit) AudioComponentInstanceDispose(out.unit);
    if (out.speed) AudioComponentInstanceDispose(out.speed);
    out.unit = out.speed = NULL;
}

/* Opens the default device for interleaved stereo S16. Returns 0 or a CoreAudio error. */
int32_t gl_audio_out_open(uint32_t sample_rate, uint32_t latency_us) {
    if (out.unit) return -EBUSY;
    OSStatus result = new_unit(kAudioUnitType_Output, kAudioUnitSubType_DefaultOutput, &out.unit);
    if (result == noErr) result = new_unit(kAudioUnitType_FormatConverter, kAudioUnitSubType_Varispeed, &out.speed);
    if (result != noErr) { dispose(); return result; }
    AudioStreamBasicDescription format = {
        .mSampleRate = sample_rate,
        .mFormatID = kAudioFormatLinearPCM,
        .mFormatFlags = kAudioFormatFlagsNativeFloatPacked | kAudioFormatFlagIsNonInterleaved,
        .mBytesPerPacket = 4, .mFramesPerPacket = 1, .mBytesPerFrame = 4,
        .mChannelsPerFrame = 2, .mBitsPerChannel = 32,
    };
    AURenderCallbackStruct callback = { .inputProc = render };
    uint64_t capacity = (uint64_t)sample_rate * latency_us / 1000000u;
    out.capacity = capacity < RING_FRAMES ? (uint32_t)capacity : RING_FRAMES;
    atomic_store(&out.written, 0);
    atomic_store(&out.read, 0);
    atomic_store(&out.underruns, 0);
    atomic_store(&out.dry, 1);
    out.dropped_frames = 0;
    AudioUnitConnection connection = { .sourceAudioUnit = out.speed };
    result = AudioUnitSetProperty(out.speed, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &format, sizeof format);
    if (result == noErr) result = AudioUnitSetProperty(out.speed, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 0, &format, sizeof format);
    if (result == noErr) result = AudioUnitSetProperty(out.speed, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &callback, sizeof callback);
    if (result == noErr) result = AudioUnitSetProperty(out.unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &format, sizeof format);
    if (result == noErr) result = AudioUnitSetProperty(out.unit, kAudioUnitProperty_MakeConnection, kAudioUnitScope_Input, 0, &connection, sizeof connection);
    if (result == noErr) result = AudioUnitInitialize(out.speed);
    if (result == noErr) result = AudioUnitInitialize(out.unit);
    if (result == noErr) result = AudioOutputUnitStart(out.unit);
    if (result != noErr) {
        dispose();
        return result;
    }
    /* What the device holds beyond the ring, at the device's rate. */
    UInt32 buffer = 0, size = sizeof buffer;
    Float64 latency = 0, device_rate = sample_rate;
    AudioUnitGetProperty(out.unit, kAudioDevicePropertyBufferFrameSize, kAudioUnitScope_Global, 0, &buffer, &size);
    size = sizeof latency;
    AudioUnitGetProperty(out.unit, kAudioUnitProperty_Latency, kAudioUnitScope_Global, 0, &latency, &size);
    size = sizeof device_rate;
    AudioUnitGetProperty(out.unit, kAudioUnitProperty_SampleRate, kAudioUnitScope_Output, 0, &device_rate, &size);
    out.device_frames = (uint32_t)(latency * sample_rate + (device_rate > 0 ? buffer * sample_rate / device_rate : buffer));
    return 0;
}

static uint32_t queued(void) {
    return (uint32_t)(atomic_load_explicit(&out.written, memory_order_relaxed) - atomic_load_explicit(&out.read, memory_order_acquire));
}

/* Queues interleaved stereo samples without blocking. What does not fit is dropped and counted. */
void gl_audio_out_write(const int16_t *samples, size_t count) {
    if (!out.unit || count < 2) return;
    uint64_t written = atomic_load_explicit(&out.written, memory_order_relaxed);
    int dry = atomic_load_explicit(&out.dry, memory_order_acquire);
    /* Half a ring of silence first, so playback has slack in both directions. */
    for (uint32_t left = dry ? out.capacity / 2 : 0; left > queued(); ) {
        uint64_t at = written % RING_FRAMES * 2;
        out.ring[at] = out.ring[at + 1] = 0;
        atomic_store_explicit(&out.written, ++written, memory_order_release);
    }
    size_t frames = count / 2, used = queued();
    size_t room = used < out.capacity ? out.capacity - used : 0;
    size_t taken = frames < room ? frames : room;
    for (size_t i = 0; i < taken; i++) {
        uint64_t at = (written + i) % RING_FRAMES * 2;
        out.ring[at] = samples[i * 2];
        out.ring[at + 1] = samples[i * 2 + 1];
    }
    atomic_store_explicit(&out.written, written + taken, memory_order_release);
    out.dropped_frames += frames - taken;
    if (dry) atomic_store_explicit(&out.dry, 0, memory_order_release);
}

/* Frames queued but not yet heard. */
uint32_t gl_audio_out_delay(void) { return out.unit ? queued() + out.device_frames : 0; }

/* 1.0 plays at the rate given to `gl_audio_out_open`, and 0.999 a tenth of a percent slower. */
void gl_audio_out_set_speed(double speed) {
    if (out.speed) AudioUnitSetParameter(out.speed, kVarispeedParam_PlaybackRate, kAudioUnitScope_Global, 0, (float)speed, 0);
}

uint64_t gl_audio_out_underruns(void) { return atomic_load(&out.underruns); }
uint64_t gl_audio_out_dropped(void) { return out.dropped_frames; }

void gl_audio_out_close(void) {
    if (!out.unit) return;
    AudioOutputUnitStop(out.unit);
    dispose();
}
