/* Gamepads for the Blood player on macOS, through the GameController framework. The same functions
 * as the SDL3 shim in `gamepad.c`, and the same virtual controllers as `gamepad_virtual.c`, which
 * use SDL's button and axis numbers. */
#import <GameController/GameController.h>
#include <stdint.h>

#include "gamepad.h"

static GCController *pads[GL_PAD_PORTS];

/* ANALOG_DEADZONE in mappings.ts, and the travel at which browsers call a trigger pressed. */
#define STICK_THRESHOLD 0.5f
#define TRIGGER_THRESHOLD (30.0f / 255.0f)
#define MAX_VIRTUAL 8

static GCController *virtual_pads[MAX_VIRTUAL];

int32_t gl_pad_port_of(uint32_t instance) {
    if (instance == 0 || instance > MAX_VIRTUAL || !virtual_pads[instance - 1]) return -1;
    for (int32_t port = 0; port < GL_PAD_PORTS; port++) {
        if (pads[port] == virtual_pads[instance - 1]) return port;
    }
    return -1;
}

/* Starts gamepad input. Returns 0 on success. */
int32_t gl_pad_open(void) { return 0; }

/* Handles controllers coming and going; a controller keeps its port until it is unplugged. */
void gl_pad_poll(void) {
    @autoreleasepool {
        NSMutableArray<GCController *> *present = [[GCController controllers] mutableCopy];
        for (int i = 0; i < MAX_VIRTUAL; i++) {
            if (virtual_pads[i]) [present addObject:virtual_pads[i]];
        }
        for (int port = 0; port < GL_PAD_PORTS; port++) {
            if (!pads[port]) continue;
            if ([present indexOfObjectIdenticalTo:pads[port]] == NSNotFound) pads[port] = nil;
            else [present removeObjectIdenticalTo:pads[port]];
        }
        for (GCController *pad in present) {
            if (!pad.extendedGamepad) continue;
            for (int port = 0; port < GL_PAD_PORTS; port++) {
                if (pads[port]) continue;
                pads[port] = pad;
                break;
            }
        }
    }
}

/* The held buttons of the controller on `port` as a libretro joypad mask, matched by position. */
uint32_t gl_pad_state(uint32_t port) {
    if (port >= GL_PAD_PORTS || !pads[port]) return 0;
    @autoreleasepool {
        GCExtendedGamepad *pad = pads[port].extendedGamepad;
        uint32_t mask = 0;
#define HELD(button, id) if ((button).pressed) mask |= 1u << (id)
        HELD(pad.buttonA, 0);
        HELD(pad.buttonX, 1);
        HELD(pad.buttonOptions, 2);
        HELD(pad.buttonMenu, 3);
        HELD(pad.dpad.up, 4);
        HELD(pad.dpad.down, 5);
        HELD(pad.dpad.left, 6);
        HELD(pad.dpad.right, 7);
        HELD(pad.buttonB, 8);
        HELD(pad.buttonY, 9);
        HELD(pad.leftShoulder, 10);
        HELD(pad.rightShoulder, 11);
        HELD(pad.leftThumbstickButton, 14);
        HELD(pad.rightThumbstickButton, 15);
#undef HELD
        float x = pad.leftThumbstick.xAxis.value, y = pad.leftThumbstick.yAxis.value;
        if (y > STICK_THRESHOLD) mask |= 1u << 4;
        if (y < -STICK_THRESHOLD) mask |= 1u << 5;
        if (x < -STICK_THRESHOLD) mask |= 1u << 6;
        if (x > STICK_THRESHOLD) mask |= 1u << 7;
        if (pad.leftTrigger.value > TRIGGER_THRESHOLD) mask |= 1u << 12;
        if (pad.rightTrigger.value > TRIGGER_THRESHOLD) mask |= 1u << 13;
        return mask;
    }
}

/* How many controllers are plugged in and in use. */
uint32_t gl_pad_count(void) {
    uint32_t count = 0;
    for (int port = 0; port < GL_PAD_PORTS; port++) count += pads[port] != nil;
    return count;
}

void gl_pad_close(void) {
    for (int port = 0; port < GL_PAD_PORTS; port++) pads[port] = nil;
}

/* Plugs in a virtual controller and returns its number, or 0. */
uint32_t gl_pad_virtual_attach(void) {
    for (uint32_t i = 0; i < MAX_VIRTUAL; i++) {
        if (virtual_pads[i]) continue;
        virtual_pads[i] = [GCController controllerWithExtendedGamepad];
        return virtual_pads[i] ? i + 1 : 0;
    }
    return 0;
}

int32_t gl_pad_virtual_port(uint32_t instance) { return gl_pad_port_of(instance); }

static GCExtendedGamepad *virtual_pad(uint32_t instance) {
    return instance == 0 || instance > MAX_VIRTUAL ? nil : virtual_pads[instance - 1].extendedGamepad;
}

void gl_pad_virtual_button(uint32_t instance, int32_t button, uint32_t down) {
    GCExtendedGamepad *pad = virtual_pad(instance);
    GCControllerButtonInput *input = nil;
    switch (button) {
        case 0: input = pad.buttonA; break;
        case 1: input = pad.buttonB; break;
        case 2: input = pad.buttonX; break;
        case 3: input = pad.buttonY; break;
    }
    [input setValue:down ? 1.0f : 0.0f];
}

void gl_pad_virtual_axis(uint32_t instance, int32_t axis, int32_t value) {
    GCExtendedGamepad *pad = virtual_pad(instance);
    float amount = (float)value / 32767.0f;
    GCControllerDirectionPad *stick = pad.leftThumbstick;
    switch (axis) {
        case 0: [stick setValueForXAxis:amount yAxis:stick.yAxis.value]; break;
        /* SDL's sticks point down for positive values, and GameController's point up. */
        case 1: [stick setValueForXAxis:stick.xAxis.value yAxis:-amount]; break;
        case 4: [pad.leftTrigger setValue:amount]; break;
        case 5: [pad.rightTrigger setValue:amount]; break;
    }
}

void gl_pad_virtual_detach(uint32_t instance) {
    if (instance != 0 && instance <= MAX_VIRTUAL) virtual_pads[instance - 1] = nil;
}
