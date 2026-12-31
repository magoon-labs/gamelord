/* Virtual controllers for testing gamepad.c without hardware. */
#include <SDL3/SDL.h>
#include <stdint.h>

#include "gamepad.h"

/* Plugs in a virtual controller and returns its SDL instance id, or 0. */
uint32_t gl_pad_virtual_attach(void) {
    SDL_VirtualJoystickDesc desc;
    SDL_INIT_INTERFACE(&desc);
    desc.type = SDL_JOYSTICK_TYPE_GAMEPAD;
    desc.naxes = SDL_GAMEPAD_AXIS_COUNT;
    desc.nbuttons = SDL_GAMEPAD_BUTTON_COUNT;
    desc.name = "GameLord test controller";
    return SDL_AttachVirtualJoystick(&desc);
}

int32_t gl_pad_virtual_port(uint32_t instance) { return gl_pad_port_of(instance); }

void gl_pad_virtual_button(uint32_t instance, int32_t button, uint32_t down) {
    SDL_SetJoystickVirtualButton(SDL_GetJoystickFromID(instance), button, down != 0);
}

void gl_pad_virtual_axis(uint32_t instance, int32_t axis, int32_t value) {
    SDL_SetJoystickVirtualAxis(SDL_GetJoystickFromID(instance), axis, (Sint16)value);
}

void gl_pad_virtual_detach(uint32_t instance) { SDL_DetachVirtualJoystick(instance); }
