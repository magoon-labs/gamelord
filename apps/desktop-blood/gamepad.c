/* Gamepads for the Blood player, through SDL3's controller database. Blood's `ui` has no desktop
 * gamepad input. Only SDL's gamepad subsystem starts: no SDL window, video or audio. */
#include <SDL3/SDL.h>
#include <stdint.h>

#include "gamepad.h"

static SDL_Gamepad *pads[GL_PAD_PORTS];

/* libretro joypad ids by SDL button, matched by position (SDL south is libretro B), the same as
 * STANDARD_GAMEPAD_MAPPING in packages/ui/gamepad/mappings.ts. */
static const struct { SDL_GamepadButton button; uint32_t id; } button_map[] = {
    { SDL_GAMEPAD_BUTTON_SOUTH, 0 },          { SDL_GAMEPAD_BUTTON_WEST, 1 },
    { SDL_GAMEPAD_BUTTON_BACK, 2 },           { SDL_GAMEPAD_BUTTON_START, 3 },
    { SDL_GAMEPAD_BUTTON_DPAD_UP, 4 },        { SDL_GAMEPAD_BUTTON_DPAD_DOWN, 5 },
    { SDL_GAMEPAD_BUTTON_DPAD_LEFT, 6 },      { SDL_GAMEPAD_BUTTON_DPAD_RIGHT, 7 },
    { SDL_GAMEPAD_BUTTON_EAST, 8 },           { SDL_GAMEPAD_BUTTON_NORTH, 9 },
    { SDL_GAMEPAD_BUTTON_LEFT_SHOULDER, 10 }, { SDL_GAMEPAD_BUTTON_RIGHT_SHOULDER, 11 },
    { SDL_GAMEPAD_BUTTON_LEFT_STICK, 14 },    { SDL_GAMEPAD_BUTTON_RIGHT_STICK, 15 },
};

/* ANALOG_DEADZONE in mappings.ts, and the travel at which browsers call a trigger pressed. */
#define STICK_THRESHOLD (SDL_JOYSTICK_AXIS_MAX / 2)
#define TRIGGER_THRESHOLD (SDL_JOYSTICK_AXIS_MAX * 30 / 255)

int32_t gl_pad_port_of(uint32_t instance) {
    for (int32_t port = 0; port < GL_PAD_PORTS; port++) {
        if (pads[port] && SDL_GetGamepadID(pads[port]) == instance) return port;
    }
    return -1;
}

/* Starts gamepad input. Returns 0 on success. */
int32_t gl_pad_open(void) {
    /* SDL would otherwise swallow Ctrl+C. */
    SDL_SetHint(SDL_HINT_NO_SIGNAL_HANDLERS, "1");
    return SDL_InitSubSystem(SDL_INIT_GAMEPAD) ? 0 : -1;
}

/* Handles controllers coming and going; a controller keeps its port until it is unplugged. */
void gl_pad_poll(void) {
    SDL_Event event;
    while (SDL_PollEvent(&event)) {
        if (event.type == SDL_EVENT_GAMEPAD_ADDED && gl_pad_port_of(event.gdevice.which) < 0) {
            for (int port = 0; port < GL_PAD_PORTS; port++) {
                if (pads[port]) continue;
                pads[port] = SDL_OpenGamepad(event.gdevice.which);
                break;
            }
        } else if (event.type == SDL_EVENT_GAMEPAD_REMOVED) {
            int32_t port = gl_pad_port_of(event.gdevice.which);
            if (port < 0) continue;
            SDL_CloseGamepad(pads[port]);
            pads[port] = NULL;
        }
    }
}

/* The held buttons of the controller on `port` as a libretro joypad mask. */
uint32_t gl_pad_state(uint32_t port) {
    if (port >= GL_PAD_PORTS || !pads[port]) return 0;
    SDL_Gamepad *pad = pads[port];
    uint32_t mask = 0;
    for (size_t i = 0; i < SDL_arraysize(button_map); i++) {
        if (SDL_GetGamepadButton(pad, button_map[i].button)) mask |= 1u << button_map[i].id;
    }
    Sint16 x = SDL_GetGamepadAxis(pad, SDL_GAMEPAD_AXIS_LEFTX);
    Sint16 y = SDL_GetGamepadAxis(pad, SDL_GAMEPAD_AXIS_LEFTY);
    if (y < -STICK_THRESHOLD) mask |= 1u << 4;
    if (y > STICK_THRESHOLD) mask |= 1u << 5;
    if (x < -STICK_THRESHOLD) mask |= 1u << 6;
    if (x > STICK_THRESHOLD) mask |= 1u << 7;
    if (SDL_GetGamepadAxis(pad, SDL_GAMEPAD_AXIS_LEFT_TRIGGER) > TRIGGER_THRESHOLD) mask |= 1u << 12;
    if (SDL_GetGamepadAxis(pad, SDL_GAMEPAD_AXIS_RIGHT_TRIGGER) > TRIGGER_THRESHOLD) mask |= 1u << 13;
    return mask;
}

/* How many controllers are plugged in and in use. */
uint32_t gl_pad_count(void) {
    uint32_t count = 0;
    for (int port = 0; port < GL_PAD_PORTS; port++) count += pads[port] != NULL;
    return count;
}

void gl_pad_close(void) {
    for (int port = 0; port < GL_PAD_PORTS; port++) {
        if (pads[port]) SDL_CloseGamepad(pads[port]);
        pads[port] = NULL;
    }
    SDL_QuitSubSystem(SDL_INIT_GAMEPAD);
}
