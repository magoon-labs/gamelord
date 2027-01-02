/* A tiny libretro core for the host's tests. `build-patched.sh` builds it as a shared library, so the
 * tests load it the way they would load a real one.
 *
 * The ROM's first byte picks the pixel format ('0', '1' or '2'); 'X' is rejected. Each frame is 2x2:
 * red, green / blue, white, with padding after each row. Every third frame repeats the one before.
 * A save state is a text report of what the core was given. A 'B' as the ROM's second byte gives the
 * game 16 bytes of battery memory, which start as 0xff and whose first byte counts up each frame.
 */
#include <stdio.h>
#include <string.h>

#include "libretro.h"

#define API __attribute__((visibility("default")))
#define GET_CAN_DUPE 3

static retro_environment_t environment;
static retro_video_refresh_t video;
static retro_audio_sample_t audio_one;
static retro_audio_sample_batch_t audio_many;
static retro_input_poll_t input_poll;
static retro_input_state_t input_state;

static char report[512];
static char game[256];
static unsigned format, frames;
static uint8_t battery[16];
static bool has_battery;

API void retro_set_environment(retro_environment_t callback) { environment = callback; }
API void retro_set_video_refresh(retro_video_refresh_t callback) { video = callback; }
API void retro_set_audio_sample(retro_audio_sample_t callback) { audio_one = callback; }
API void retro_set_audio_sample_batch(retro_audio_sample_batch_t callback) { audio_many = callback; }
API void retro_set_input_poll(retro_input_poll_t callback) { input_poll = callback; }
API void retro_set_input_state(retro_input_state_t callback) { input_state = callback; }

API void retro_init(void) { frames = 0; }
API void retro_deinit(void) {}
API void retro_get_system_info(struct retro_system_info *info) {
    memset(info, 0, sizeof *info);
    info->library_name = "Test Core";
    info->library_version = "1";
    info->valid_extensions = "test";
}
API void retro_get_system_av_info(struct retro_system_av_info *info) {
    info->geometry = (struct retro_game_geometry){2, 2, 4, 4, 1.5f};
    info->timing = (struct retro_system_timing){50.5, 32000.0};
}

API bool retro_load_game(const struct retro_game_info *info) {
    const char *data = info->data, *system = NULL, *save = NULL;
    bool dupe = false, updated = true;
    struct retro_log_callback log = {0};
    struct retro_variable variable = {"unknown_option", "untouched"};
    if (!data || data[0] == 'X') return false;
    format = (unsigned)(data[0] - '0');
    has_battery = info->size > 1 && data[1] == 'B';
    memset(battery, 0xff, sizeof battery);
    environment(RETRO_ENVIRONMENT_SET_PIXEL_FORMAT, &format);
    environment(RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY, &system);
    environment(RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY, &save);
    environment(GET_CAN_DUPE, &dupe);
    environment(RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE, &updated);
    bool found = environment(RETRO_ENVIRONMENT_GET_VARIABLE, &variable);
    if (environment(RETRO_ENVIRONMENT_GET_LOG_INTERFACE, &log)) log.log(RETRO_LOG_INFO, "not shown %d\n", 1);
    bool unknown = environment(0xffff, NULL);
    snprintf(game, sizeof game, "path=%s size=%zu system=%s save=%s dupe=%d updated=%d option=%d%s unknown=%d",
             info->path, info->size, system, save, dupe, updated, found, variable.value ? variable.value : "null", unknown);
    return true;
}
API void retro_unload_game(void) {}

API void retro_run(void) {
    static const uint32_t pixels[3][4] = {
        {0x7c00, 0x03e0, 0x001f, 0x7fff}, {0xff0000, 0x00ff00, 0x0000ff, 0xffffff}, {0xf800, 0x07e0, 0x001f, 0xffff}};
    uint8_t picture[32];
    size_t size = format == RETRO_PIXEL_FORMAT_XRGB8888 ? 4 : 2, pitch = size * 2 + 4;
    memset(picture, 0xee, sizeof picture);
    for (unsigned i = 0; i < 4; i++) memcpy(picture + (i / 2) * pitch + (i % 2) * size, &pixels[format][i], size);
    input_poll();
    frames++;
    battery[0]++;
    video(frames % 3 == 0 ? NULL : picture, 2, 2, pitch);
    static const int16_t samples[] = {2, -2, 3, -3};
    audio_one(1, -1);
    size_t taken = audio_many(samples, 2);
    snprintf(report, sizeof report, "%s frames=%u taken=%zu a=%d b=%d mask=%d port9=%d mouse=%d", game, frames, taken,
             input_state(0, RETRO_DEVICE_JOYPAD, 0, 8), input_state(0, RETRO_DEVICE_JOYPAD, 0, 0),
             input_state(1, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_MASK),
             input_state(9, RETRO_DEVICE_JOYPAD, 0, 8), input_state(0, 2, 0, 8));
}
API void retro_reset(void) {
    frames = 0;
    struct retro_game_geometry wider = {4, 2, 4, 4, 0.0f};
    environment(RETRO_ENVIRONMENT_SET_GEOMETRY, &wider);
}

API void *retro_get_memory_data(unsigned kind) { return kind == 0 && has_battery ? battery : NULL; }
API size_t retro_get_memory_size(unsigned kind) { return kind == 0 && has_battery ? sizeof battery : 0; }

API size_t retro_serialize_size(void) { return sizeof report; }
API bool retro_serialize(void *data, size_t size) {
    if (size < sizeof report) return false;
    memcpy(data, report, sizeof report);
    return true;
}
API bool retro_unserialize(const void *data, size_t size) {
    if (size != sizeof report) return false;
    memcpy(report, data, sizeof report);
    return true;
}
