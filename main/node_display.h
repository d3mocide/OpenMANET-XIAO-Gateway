#pragma once

#include <stdbool.h>
#include <stddef.h>

#include "gw_config.h"

/* The display is optional. BOOT gestures work as before when it is absent. */
void node_display_start(gw_config_t *cfg);
bool node_display_wake(void);
const char *node_display_state(void);
void node_display_request_pairing(void);
void node_display_onboarding_reopened(void);
bool node_display_pairing_active(void);
