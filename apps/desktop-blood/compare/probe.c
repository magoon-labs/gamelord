/* Watches the screen and presses keys, the same way for any app.
 *
 *   probe X Y watch MILLISECONDS    log every display refresh
 *   probe X Y press TIMES           also press Z that many times, at random moments
 *
 * Prints "F MICROSECONDS R G B" for each refresh, with the color at X Y and the time the compositor
 * showed it, and "P MICROSECONDS" for each key press. Both use the monotonic clock.
 */
#define _GNU_SOURCE
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/select.h>
#include <time.h>
#include <unistd.h>
#include <wayland-client.h>
#include <xkbcommon/xkbcommon.h>

#include "screencopy.h"
#include "virtual-keyboard.h"

#define KEY_Z 44
#define HOLD_US 120000
#define PAUSE_US 200000
#define PAUSE_JITTER_US 50000

typedef struct zwlr_screencopy_frame_v1 Frame;

static struct wl_display *display;
static struct wl_shm *shm;
static struct wl_seat *seat;
static struct wl_output *output;
static struct zwlr_screencopy_manager_v1 *screencopy;
static struct zwp_virtual_keyboard_manager_v1 *keyboards;

static struct wl_buffer *buffer;
static uint32_t *pixels;
static uint32_t pixel_format;
static bool finished, failed;
static int64_t shown_at;

static void die(const char *message) {
    fprintf(stderr, "probe: %s\n", message);
    exit(1);
}

static int64_t now(void) {
    struct timespec time;
    clock_gettime(CLOCK_MONOTONIC, &time);
    return time.tv_sec * 1000000LL + time.tv_nsec / 1000;
}

static void on_global(void *data, struct wl_registry *registry, uint32_t name, const char *interface, uint32_t version) {
    (void)data, (void)version;
#define BIND(variable, type) \
    if (!strcmp(interface, type.name) && !variable) variable = wl_registry_bind(registry, name, &type, 1)
    BIND(shm, wl_shm_interface);
    BIND(seat, wl_seat_interface);
    BIND(output, wl_output_interface);
    BIND(screencopy, zwlr_screencopy_manager_v1_interface);
    BIND(keyboards, zwp_virtual_keyboard_manager_v1_interface);
#undef BIND
}
static void on_global_remove(void *data, struct wl_registry *registry, uint32_t name) {
    (void)data, (void)registry, (void)name;
}

static void on_buffer(void *data, Frame *frame, uint32_t format, uint32_t width, uint32_t height, uint32_t stride) {
    (void)data;
    if (!buffer) {
        size_t size = (size_t)stride * height;
        int file = memfd_create("probe", 0);
        if (file < 0 || ftruncate(file, (off_t)size) != 0) die("no shared memory");
        pixels = mmap(NULL, size, PROT_READ | PROT_WRITE, MAP_SHARED, file, 0);
        if (pixels == MAP_FAILED) die("no shared memory");
        struct wl_shm_pool *pool = wl_shm_create_pool(shm, file, (int32_t)size);
        buffer = wl_shm_pool_create_buffer(pool, 0, (int32_t)width, (int32_t)height, (int32_t)stride, format);
        pixel_format = format;
    }
    zwlr_screencopy_frame_v1_copy(frame, buffer);
}
static void on_flags(void *data, Frame *frame, uint32_t flags) { (void)data, (void)frame, (void)flags; }
static void on_ready(void *data, Frame *frame, uint32_t seconds_high, uint32_t seconds_low, uint32_t nanoseconds) {
    (void)data, (void)frame;
    shown_at = (int64_t)(((uint64_t)seconds_high << 32) | seconds_low) * 1000000 + nanoseconds / 1000;
    finished = true;
}
static void on_failed(void *data, Frame *frame) {
    (void)data, (void)frame;
    finished = failed = true;
}

static struct zwp_virtual_keyboard_v1 *create_keyboard(void) {
    struct zwp_virtual_keyboard_v1 *keyboard = zwp_virtual_keyboard_manager_v1_create_virtual_keyboard(keyboards, seat);
    struct xkb_context *context = xkb_context_new(XKB_CONTEXT_NO_FLAGS);
    struct xkb_rule_names us = {.layout = "us"};
    struct xkb_keymap *keymap = xkb_keymap_new_from_names(context, &us, XKB_KEYMAP_COMPILE_NO_FLAGS);
    if (!keymap) die("no US keyboard layout");
    char *text = xkb_keymap_get_as_string(keymap, XKB_KEYMAP_FORMAT_TEXT_V1);
    size_t size = strlen(text) + 1;
    int file = memfd_create("keymap", 0);
    if (file < 0 || write(file, text, size) != (ssize_t)size) die("no shared memory");
    zwp_virtual_keyboard_v1_keymap(keyboard, WL_KEYBOARD_KEYMAP_FORMAT_XKB_V1, file, (uint32_t)size);
    wl_display_roundtrip(display);
    usleep(500000); /* let the app take in the new keyboard */
    return keyboard;
}

/* Never outlives the session or the script that started it. */
static void check_alive(void) {
    if (wl_display_get_error(display) || getppid() == 1) die("the session ended");
}

/* Handles compositor events until something arrives or `wait_us` passes. */
static void dispatch(int64_t wait_us) {
    while (wl_display_prepare_read(display) != 0) wl_display_dispatch_pending(display);
    wl_display_flush(display);
    struct timespec timeout = {0, (wait_us < 0 ? 0 : wait_us > 100000 ? 100000 : wait_us) * 1000};
    int file = wl_display_get_fd(display);
    fd_set ready;
    FD_ZERO(&ready);
    FD_SET(file, &ready);
    if (pselect(file + 1, &ready, NULL, NULL, &timeout, NULL) > 0) wl_display_read_events(display);
    else wl_display_cancel_read(display);
    wl_display_dispatch_pending(display);
}

int main(int argc, char **argv) {
    if (argc != 5) die("usage: probe X Y watch MILLISECONDS | probe X Y press TIMES");
    int x = atoi(argv[1]), y = atoi(argv[2]);
    bool pressing = !strcmp(argv[3], "press");
    int64_t amount = atoll(argv[4]);

    display = wl_display_connect(NULL);
    if (!display) die("no Wayland session");
    static const struct wl_registry_listener registry_listener = {on_global, on_global_remove};
    wl_registry_add_listener(wl_display_get_registry(display), &registry_listener, NULL);
    wl_display_roundtrip(display);
    if (!shm || !seat || !output || !screencopy || !keyboards)
        die("the compositor lacks wlr-screencopy or virtual-keyboard");

    static const struct zwlr_screencopy_frame_v1_listener frame_listener = {on_buffer, on_flags, on_ready, on_failed};
    struct zwp_virtual_keyboard_v1 *keyboard = pressing ? create_keyboard() : NULL;
    srand(7);
    int64_t started = now(), next_key = started + 300000;
    bool held = false;

    while (pressing ? amount > 0 || held : now() - started < amount * 1000) {
        check_alive();
        Frame *frame = zwlr_screencopy_manager_v1_capture_output_region(screencopy, 0, output, x, y, 4, 4);
        zwlr_screencopy_frame_v1_add_listener(frame, &frame_listener, NULL);
        finished = failed = false;
        wl_display_flush(display);
        while (!finished) {
            check_alive();
            if (keyboard && now() >= next_key) {
                held = !held;
                zwp_virtual_keyboard_v1_key(keyboard, (uint32_t)(now() / 1000), KEY_Z,
                                            held ? WL_KEYBOARD_KEY_STATE_PRESSED : WL_KEYBOARD_KEY_STATE_RELEASED);
                wl_display_flush(display);
                if (held) {
                    printf("P %lld\n", (long long)now());
                    amount--;
                    next_key = now() + HOLD_US;
                } else {
                    next_key = amount > 0 ? now() + PAUSE_US + rand() % PAUSE_JITTER_US : INT64_MAX;
                }
            }
            dispatch(keyboard ? next_key - now() : 100000);
        }
        if (!failed) {
            uint32_t pixel = pixels[0];
            bool red_first = pixel_format == 0x34324258 /* XB24 */ || pixel_format == 0x34324241 /* AB24 */;
            uint32_t low = pixel & 255, middle = pixel >> 8 & 255, high = pixel >> 16 & 255;
            printf("F %lld %u %u %u\n", (long long)shown_at, red_first ? low : high, middle, red_first ? high : low);
        }
        zwlr_screencopy_frame_v1_destroy(frame);
    }
    return 0;
}
