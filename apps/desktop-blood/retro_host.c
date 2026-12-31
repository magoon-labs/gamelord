/* Minimal libretro frontend shim for the Blood player.
 *
 * libretro delivers video, audio and input through C callbacks that carry no context pointer,
 * so the callback state has to live in C globals. This file owns that state and exposes a flat,
 * pull-style API (`gl_*`) that Blood calls through an `extern service`. Software-rendered cores
 * only: hardware render requests are refused.
 */
#include <dlfcn.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "libretro.h"

/* Missing from the trimmed header shared with the Electron addon. */
#ifndef RETRO_ENVIRONMENT_GET_CAN_DUPE
#define RETRO_ENVIRONMENT_GET_CAN_DUPE 3
#endif
#ifndef RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO
#define RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO 32
#endif

#define GL_PATH_MAX 4096
#define GL_MAX_PORTS 4
/* One second of 48 kHz stereo; the oldest samples are dropped when the consumer falls behind. */
#define GL_AUDIO_CAPACITY (48000 * 2)

static struct {
    void *handle;
    void (*init)(void);
    void (*deinit)(void);
    void (*get_system_info)(struct retro_system_info *);
    void (*get_system_av_info)(struct retro_system_av_info *);
    bool (*load_game)(const struct retro_game_info *);
    void (*unload_game)(void);
    void (*run)(void);
    void (*reset)(void);
    size_t (*serialize_size)(void);
    bool (*serialize)(void *, size_t);
    bool (*unserialize)(const void *, size_t);

    bool game_loaded;
    bool need_fullpath;
    void *rom_data;
    char rom_path[GL_PATH_MAX];
    char system_dir[GL_PATH_MAX];
    char save_dir[GL_PATH_MAX];
    char name[128];

    unsigned pixel_format;
    struct retro_system_av_info av_info;

    uint8_t *frame; /* RGBA8888, tightly packed */
    size_t frame_capacity;
    uint32_t frame_width;
    uint32_t frame_height;
    uint64_t frame_count;

    int16_t audio[GL_AUDIO_CAPACITY];
    size_t audio_read;
    size_t audio_len;

    uint32_t input[GL_MAX_PORTS];

    char error[512];
} g;

static void set_error(const char *format, ...) {
    va_list args;
    va_start(args, format);
    vsnprintf(g.error, sizeof g.error, format, args);
    va_end(args);
}

/* Copies a (pointer, length) string from Blood into a NUL-terminated buffer. */
static bool copy_path(char *out, const uint8_t *text, size_t length) {
    if (length >= GL_PATH_MAX) {
        set_error("path is longer than %d bytes", GL_PATH_MAX - 1);
        return false;
    }
    memcpy(out, text, length);
    out[length] = '\0';
    return true;
}

static void core_log(enum retro_log_level level, const char *format, ...) {
    if (level < RETRO_LOG_WARN) return;
    va_list args;
    va_start(args, format);
    fputs("[core] ", stderr);
    vfprintf(stderr, format, args);
    va_end(args);
}

static bool environment(unsigned command, void *data) {
    switch (command) {
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
        ((struct retro_log_callback *)data)->log = core_log;
        return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE:
        *(bool *)data = true;
        return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:
        g.pixel_format = *(const unsigned *)data;
        return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
        *(const char **)data = g.system_dir;
        return true;
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:
        *(const char **)data = g.save_dir;
        return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE:
        /* No core options yet: a NULL value tells the core to use its default. */
        ((struct retro_variable *)data)->value = NULL;
        return false;
    case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE:
        *(bool *)data = false;
        return true;
    case RETRO_ENVIRONMENT_SET_GEOMETRY:
        g.av_info.geometry = *(const struct retro_game_geometry *)data;
        return true;
    case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO:
        g.av_info = *(const struct retro_system_av_info *)data;
        return true;
    default:
        return false;
    }
}

static void video_refresh(const void *data, unsigned width, unsigned height, size_t pitch) {
    g.frame_count++;
    if (!data) return; /* duplicated frame: keep the previous one */

    size_t needed = (size_t)width * height * 4;
    if (needed > g.frame_capacity) {
        uint8_t *grown = realloc(g.frame, needed);
        if (!grown) return;
        g.frame = grown;
        g.frame_capacity = needed;
    }
    g.frame_width = width;
    g.frame_height = height;

    uint8_t *out = g.frame;
    for (unsigned y = 0; y < height; y++) {
        const uint8_t *row = (const uint8_t *)data + (size_t)y * pitch;
        for (unsigned x = 0; x < width; x++, out += 4) {
            uint32_t red, green, blue;
            if (g.pixel_format == RETRO_PIXEL_FORMAT_XRGB8888) {
                uint32_t pixel;
                memcpy(&pixel, row + (size_t)x * 4, 4);
                red = (pixel >> 16) & 0xff;
                green = (pixel >> 8) & 0xff;
                blue = pixel & 0xff;
            } else {
                uint16_t pixel;
                memcpy(&pixel, row + (size_t)x * 2, 2);
                if (g.pixel_format == RETRO_PIXEL_FORMAT_RGB565) {
                    red = (pixel >> 11) & 0x1f;
                    green = (pixel >> 5) & 0x3f;
                    blue = pixel & 0x1f;
                    red = (red << 3) | (red >> 2);
                    green = (green << 2) | (green >> 4);
                    blue = (blue << 3) | (blue >> 2);
                } else { /* 0RGB1555 */
                    red = (pixel >> 10) & 0x1f;
                    green = (pixel >> 5) & 0x1f;
                    blue = pixel & 0x1f;
                    red = (red << 3) | (red >> 2);
                    green = (green << 3) | (green >> 2);
                    blue = (blue << 3) | (blue >> 2);
                }
            }
            out[0] = (uint8_t)red;
            out[1] = (uint8_t)green;
            out[2] = (uint8_t)blue;
            out[3] = 0xff;
        }
    }
}

static size_t audio_sample_batch(const int16_t *data, size_t frames) {
    size_t samples = frames * 2;
    for (size_t i = 0; i < samples; i++) {
        if (g.audio_len == GL_AUDIO_CAPACITY) {
            g.audio_read = (g.audio_read + 1) % GL_AUDIO_CAPACITY;
            g.audio_len--;
        }
        g.audio[(g.audio_read + g.audio_len) % GL_AUDIO_CAPACITY] = data[i];
        g.audio_len++;
    }
    return frames;
}

static void audio_sample(int16_t left, int16_t right) {
    int16_t pair[2] = {left, right};
    audio_sample_batch(pair, 1);
}

static void input_poll(void) {}

static int16_t input_state(unsigned port, unsigned device, unsigned index, unsigned id) {
    (void)index;
    if (port >= GL_MAX_PORTS || device != RETRO_DEVICE_JOYPAD) return 0;
    if (id == RETRO_DEVICE_ID_JOYPAD_MASK) return (int16_t)g.input[port];
    return (int16_t)((g.input[port] >> id) & 1);
}

static void *symbol(const char *name) {
    void *address = dlsym(g.handle, name);
    if (!address) set_error("core is missing symbol %s", name);
    return address;
}

/* Loads a core and initializes it. Returns 0 on success; see gl_last_error otherwise. */
int32_t gl_core_open(const uint8_t *core_path, size_t core_path_len, const uint8_t *system_dir,
                     size_t system_dir_len, const uint8_t *save_dir, size_t save_dir_len) {
    char path[GL_PATH_MAX];
    if (g.handle) {
        set_error("a core is already open");
        return -1;
    }
    if (!copy_path(path, core_path, core_path_len) ||
        !copy_path(g.system_dir, system_dir, system_dir_len) ||
        !copy_path(g.save_dir, save_dir, save_dir_len))
        return -1;

    g.handle = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!g.handle) {
        set_error("%s", dlerror());
        return -1;
    }

    void (*set_environment)(retro_environment_t) = symbol("retro_set_environment");
    void (*set_video_refresh)(retro_video_refresh_t) = symbol("retro_set_video_refresh");
    void (*set_audio_sample)(retro_audio_sample_t) = symbol("retro_set_audio_sample");
    void (*set_audio_sample_batch)(retro_audio_sample_batch_t) = symbol("retro_set_audio_sample_batch");
    void (*set_input_poll)(retro_input_poll_t) = symbol("retro_set_input_poll");
    void (*set_input_state)(retro_input_state_t) = symbol("retro_set_input_state");
    g.init = symbol("retro_init");
    g.deinit = symbol("retro_deinit");
    g.get_system_info = symbol("retro_get_system_info");
    g.get_system_av_info = symbol("retro_get_system_av_info");
    g.load_game = symbol("retro_load_game");
    g.unload_game = symbol("retro_unload_game");
    g.run = symbol("retro_run");
    g.reset = symbol("retro_reset");
    g.serialize_size = symbol("retro_serialize_size");
    g.serialize = symbol("retro_serialize");
    g.unserialize = symbol("retro_unserialize");
    if (!set_environment || !set_video_refresh || !set_audio_sample || !set_audio_sample_batch ||
        !set_input_poll || !set_input_state || !g.init || !g.deinit || !g.get_system_info ||
        !g.get_system_av_info || !g.load_game || !g.unload_game || !g.run ||
        !g.reset || !g.serialize_size || !g.serialize || !g.unserialize) {
        dlclose(g.handle);
        g.handle = NULL;
        return -1;
    }

    g.pixel_format = RETRO_PIXEL_FORMAT_0RGB1555;
    set_environment(environment);
    g.init();
    set_video_refresh(video_refresh);
    set_audio_sample(audio_sample);
    set_audio_sample_batch(audio_sample_batch);
    set_input_poll(input_poll);
    set_input_state(input_state);

    struct retro_system_info info = {0};
    g.get_system_info(&info);
    g.need_fullpath = info.need_fullpath;
    snprintf(g.name, sizeof g.name, "%s", info.library_name ? info.library_name : "");
    return 0;
}

/* Loads a ROM into the open core. Returns 0 on success. */
int32_t gl_core_load_game(const uint8_t *rom_path, size_t rom_path_len) {
    if (!g.handle) {
        set_error("no core is open");
        return -1;
    }
    if (!copy_path(g.rom_path, rom_path, rom_path_len)) return -1;

    struct retro_game_info game = {.path = g.rom_path};
    if (!g.need_fullpath) {
        FILE *file = fopen(g.rom_path, "rb");
        if (!file) {
            set_error("cannot open ROM %s", g.rom_path);
            return -1;
        }
        fseek(file, 0, SEEK_END);
        long size = ftell(file);
        fseek(file, 0, SEEK_SET);
        g.rom_data = size > 0 ? malloc((size_t)size) : NULL;
        if (!g.rom_data || fread(g.rom_data, 1, (size_t)size, file) != (size_t)size) {
            fclose(file);
            set_error("cannot read ROM %s", g.rom_path);
            return -1;
        }
        fclose(file);
        game.data = g.rom_data;
        game.size = (size_t)size;
    }

    if (!g.load_game(&game)) {
        set_error("core rejected ROM %s", g.rom_path);
        return -1;
    }
    g.game_loaded = true;
    g.get_system_av_info(&g.av_info);
    return 0;
}

/* Emulates one frame. Video, audio and input callbacks fire inside this call. */
void gl_core_run(void) {
    if (g.game_loaded) g.run();
}

void gl_core_reset(void) {
    if (g.game_loaded) g.reset();
}

/* The bytes a save state needs right now, or 0 if the core has none. */
size_t gl_state_size(void) { return g.game_loaded ? g.serialize_size() : 0; }

/* Writes a save state into `out`. Returns 0 on success. */
int32_t gl_state_save(uint8_t *out, size_t length) {
    return g.game_loaded && g.serialize(out, length) ? 0 : -1;
}

/* Restores a save state. Returns 0 on success. */
int32_t gl_state_load(const uint8_t *data, size_t length) {
    return g.game_loaded && g.unserialize(data, length) ? 0 : -1;
}

/* Copies the core's name (not NUL-terminated). Returns the bytes written. */
size_t gl_core_name(uint8_t *out, size_t capacity) {
    size_t length = strlen(g.name);
    if (length > capacity) length = capacity;
    memcpy(out, g.name, length);
    return length;
}

double gl_core_fps(void) { return g.av_info.timing.fps; }
/* The width-to-height ratio the picture should be shown at, allowing for non-square pixels. */
double gl_core_aspect(void) {
    const struct retro_game_geometry *geometry = &g.av_info.geometry;
    if (geometry->aspect_ratio > 0.0f) return geometry->aspect_ratio;
    return geometry->base_height ? (double)geometry->base_width / geometry->base_height : 4.0 / 3.0;
}
double gl_core_sample_rate(void) { return g.av_info.timing.sample_rate; }
uint32_t gl_frame_width(void) { return g.frame_width; }
uint32_t gl_frame_height(void) { return g.frame_height; }
uint64_t gl_frame_count(void) { return g.frame_count; }

/* Copies the latest frame as RGBA8888. Returns the bytes written, or 0 if `out` is too small. */
size_t gl_frame_copy(uint8_t *out, size_t capacity) {
    size_t needed = (size_t)g.frame_width * g.frame_height * 4;
    if (needed == 0 || needed > capacity) return 0;
    memcpy(out, g.frame, needed);
    return needed;
}

/* Sets the joypad button bitmask (bit N = RETRO_DEVICE_ID_JOYPAD_N) for a port. */
void gl_input_set(uint32_t port, uint32_t mask) {
    if (port < GL_MAX_PORTS) g.input[port] = mask;
}

/* Moves up to `capacity` interleaved stereo samples out of the audio queue. */
size_t gl_audio_drain(int16_t *out, size_t capacity) {
    size_t count = g.audio_len < capacity ? g.audio_len : capacity;
    for (size_t i = 0; i < count; i++) out[i] = g.audio[(g.audio_read + i) % GL_AUDIO_CAPACITY];
    g.audio_read = (g.audio_read + count) % GL_AUDIO_CAPACITY;
    g.audio_len -= count;
    return count;
}

/* Copies the last error message (not NUL-terminated). Returns the bytes written. */
size_t gl_last_error(uint8_t *out, size_t capacity) {
    size_t length = strlen(g.error);
    if (length > capacity) length = capacity;
    memcpy(out, g.error, length);
    return length;
}

void gl_core_close(void) {
    if (!g.handle) return;
    if (g.game_loaded) g.unload_game();
    g.deinit();
    dlclose(g.handle);
    free(g.frame);
    free(g.rom_data);
    memset(&g, 0, sizeof g);
}
