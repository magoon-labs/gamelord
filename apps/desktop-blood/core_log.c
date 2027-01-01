/* The two things the libretro host in `host.blood` can't do in Blood: take a variable number of
 * arguments, which libretro's log callback does, and keep a global, which its other callbacks need
 * because they carry no context.
 */
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>

#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif

#include "libretro.h"

static uint64_t host;

/* The running host's `std.hot` handle, or 0. */
uint64_t gl_host(void) { return host; }
void gl_set_host(uint64_t handle) { host = handle; }

/* Where `bytes` are in memory, for a core that keeps a pointer to them. */
uint64_t gl_address(const uint8_t *bytes) { return (uint64_t)(uintptr_t)bytes; }

/* Where this program is, for starting another copy of it. */
const char *gl_program_path(void) {
#ifdef __APPLE__
    static char path[4096];
    uint32_t size = sizeof path;
    return _NSGetExecutablePath(path, &size) == 0 ? path : NULL;
#else
    return "/proc/self/exe";
#endif
}

/* Cores call this themselves, so it prints warnings and errors straight away. */
void gl_core_log(enum retro_log_level level, const char *format, ...) {
    if (level < RETRO_LOG_WARN) return;
    va_list args;
    va_start(args, format);
    fputs("[core] ", stderr);
    vfprintf(stderr, format, args);
    va_end(args);
}
