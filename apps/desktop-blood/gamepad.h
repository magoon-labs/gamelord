#pragma once
#include <stdint.h>

#define GL_PAD_PORTS 4

/* The port holding SDL joystick `instance`, or -1. */
int32_t gl_pad_port_of(uint32_t instance);
