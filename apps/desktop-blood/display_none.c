/* `display_mac.m` for systems without a display clock yet: the game keeps its own. */
#include <stdint.h>

uint64_t gl_display_refreshed_at(void) { return 0; }
uint64_t gl_display_period(void) { return 0; }
uint64_t gl_display_shown_after(void) { return 0; }
/* Without one, the sound always plays as recorded. */
void gl_audio_out_set_speed(double speed) { (void)speed; }
