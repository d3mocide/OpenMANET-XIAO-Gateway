#include "node_display.h"

#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

#include "auth.h"
#include "driver/i2c_master.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "link_history.h"
#include "provisioning.h"
#include "task_stats.h"
#include "uplink_halow.h"
#include "uplink_wifi.h"

enum {
    WIDTH = 128, ROWS = 8, CHAR_WIDTH = 6,
    DISPLAY_SDA = GPIO_NUM_43, DISPLAY_SCL = GPIO_NUM_44,
    PAIRING_SECONDS = 5 * 60,
    DISPLAY_IDLE_SECONDS = 60,
};

static atomic_bool s_present;
static atomic_bool s_visible;
static atomic_uint s_pair_until;
static atomic_uint s_awake_until;

typedef struct {
    uint8_t frame[ROWS][WIDTH];
    uint8_t previous[ROWS][WIDTH];
} display_buffers_t;

/* Vertical columns, bit zero at the top. Only the display's uppercase
 * alphabet, digits and status punctuation are needed. */
static const uint8_t font[][5] = {
    ['0'-' ']= {0x3e,0x51,0x49,0x45,0x3e}, ['1'-' ']= {0,0x42,0x7f,0x40,0},
    ['2'-' ']= {0x42,0x61,0x51,0x49,0x46}, ['3'-' ']= {0x21,0x41,0x45,0x4b,0x31},
    ['4'-' ']= {0x18,0x14,0x12,0x7f,0x10}, ['5'-' ']= {0x27,0x45,0x45,0x45,0x39},
    ['6'-' ']= {0x3c,0x4a,0x49,0x49,0x30}, ['7'-' ']= {0x01,0x71,0x09,0x05,0x03},
    ['8'-' ']= {0x36,0x49,0x49,0x49,0x36}, ['9'-' ']= {0x06,0x49,0x49,0x29,0x1e},
    ['A'-' ']= {0x7e,0x11,0x11,0x11,0x7e}, ['B'-' ']= {0x7f,0x49,0x49,0x49,0x36},
    ['C'-' ']= {0x3e,0x41,0x41,0x41,0x22}, ['D'-' ']= {0x7f,0x41,0x41,0x22,0x1c},
    ['E'-' ']= {0x7f,0x49,0x49,0x49,0x41}, ['F'-' ']= {0x7f,0x09,0x09,0x09,0x01},
    ['G'-' ']= {0x3e,0x41,0x49,0x49,0x7a}, ['H'-' ']= {0x7f,0x08,0x08,0x08,0x7f},
    ['I'-' ']= {0,0x41,0x7f,0x41,0}, ['J'-' ']= {0x20,0x40,0x41,0x3f,0x01},
    ['K'-' ']= {0x7f,0x08,0x14,0x22,0x41}, ['L'-' ']= {0x7f,0x40,0x40,0x40,0x40},
    ['M'-' ']= {0x7f,0x02,0x0c,0x02,0x7f}, ['N'-' ']= {0x7f,0x04,0x08,0x10,0x7f},
    ['O'-' ']= {0x3e,0x41,0x41,0x41,0x3e}, ['P'-' ']= {0x7f,0x09,0x09,0x09,0x06},
    ['Q'-' ']= {0x3e,0x41,0x51,0x21,0x5e}, ['R'-' ']= {0x7f,0x09,0x19,0x29,0x46},
    ['S'-' ']= {0x46,0x49,0x49,0x49,0x31}, ['T'-' ']= {0x01,0x01,0x7f,0x01,0x01},
    ['U'-' ']= {0x3f,0x40,0x40,0x40,0x3f}, ['V'-' ']= {0x1f,0x20,0x40,0x20,0x1f},
    ['W'-' ']= {0x3f,0x40,0x38,0x40,0x3f}, ['X'-' ']= {0x63,0x14,0x08,0x14,0x63},
    ['Y'-' ']= {0x07,0x08,0x70,0x08,0x07}, ['Z'-' ']= {0x61,0x51,0x49,0x45,0x43},
    ['-'-' ']= {0x08,0x08,0x08,0x08,0x08}, ['.'-' ']= {0,0x60,0x60,0,0},
    [':'-' ']= {0,0x36,0x36,0,0}, ['?'-' ']= {0x02,0x01,0x51,0x09,0x06},
    ['_'-' ']= {0x40,0x40,0x40,0x40,0x40},
};

static unsigned now_seconds(void)
{
    return (unsigned)(esp_timer_get_time() / 1000000);
}

bool node_display_wake(void)
{
    if (!atomic_load(&s_present)) {
        return false;
    }
    atomic_store(&s_awake_until, now_seconds() + DISPLAY_IDLE_SECONDS);
    return true;
}

const char *node_display_state(void)
{
    if (!atomic_load(&s_present)) {
        return "unavailable";
    }
    return atomic_load(&s_visible) ? "on" : "blanked";
}

bool node_display_pairing_active(void)
{
    return atomic_load(&s_present) && now_seconds() < atomic_load(&s_pair_until) &&
           auth_is_ready() && auth_onboarding_is_open();
}

void node_display_request_pairing(void)
{
    if (!node_display_wake() || !auth_is_ready() || auth_password_is_set()) {
        return;
    }
    if (auth_reopen_onboarding() == ESP_OK) {
        node_display_onboarding_reopened();
    }
}

void node_display_onboarding_reopened(void)
{
    if (atomic_load(&s_present)) {
        atomic_store(&s_pair_until, now_seconds() + PAIRING_SECONDS);
    }
}

static void draw_text(uint8_t row[WIDTH], const char *text)
{
    for (size_t i = 0; text[i] && i < WIDTH / CHAR_WIDTH; ++i) {
        unsigned c = (uint8_t)text[i];
        if (c >= 'a' && c <= 'z') {
            c -= 'a' - 'A';
        }
        if (c < ' ' || c - ' ' >= sizeof(font) / sizeof(*font)) {
            c = '?';
        }
        memcpy(row + i * CHAR_WIDTH, font[c - ' '], sizeof(*font));
    }
}

static void build_frame(uint8_t frame[ROWS][WIDTH], const gw_config_t *cfg)
{
    char name[GW_NODE_ID_MAX_LEN + 1];
    char line[WIDTH / CHAR_WIDTH + 1];
    provisioning_config_lock();
    memcpy(name, cfg->node_id, sizeof(name));
    name[sizeof(name) - 1] = '\0';
    bool relay = cfg->role == GW_ROLE_RELAY;
    provisioning_config_unlock();

    memset(frame, 0, ROWS * WIDTH);
    draw_text(frame[0], name);
    memset(frame[1], 0x08, WIDTH);
    esp_netif_t *uplink = relay ? uplink_wifi_get_netif() : uplink_halow_get_netif();
    esp_netif_ip_info_t addr = {0};
    if (uplink != NULL) {
        esp_netif_get_ip_info(uplink, &addr);
    }

    char code[AUTH_SETUP_SECRET_HEX_LEN + 1];
    if (node_display_pairing_active() && auth_get_setup_secret_hex(code, sizeof(code))) {
        draw_text(frame[2], "PAIR IN PI LUCI");
        for (unsigned row = 0; row < 2; ++row) {
            const char *part = code + row * 16;
            snprintf(line, sizeof(line), "%.4s %.4s %.4s %.4s", part, part + 4, part + 8, part + 12);
            draw_text(frame[3 + row], line);
        }
        unsigned until = atomic_load(&s_pair_until);
        unsigned now = now_seconds();
        unsigned remaining = until > now ? until - now : 0;
        if (remaining > PAIRING_SECONDS) {
            remaining = PAIRING_SECONDS;
        }
        snprintf(line, sizeof(line), "EXPIRES IN %u:%02u", remaining / 60, remaining % 60);
        draw_text(frame[6], line);
        return;
    }

    bool link_up = relay ? uplink_wifi_get_link_state() == WIFI_UPLINK_UP :
                           uplink_halow_get_link_state() == UPLINK_LINK_UP;
    bool ready = link_up && addr.ip.addr != 0;
    snprintf(line, sizeof(line), "%s %s", relay ? "WIFI" : "HALOW", ready ? "CONNECTED" : "SEARCHING");
    draw_text(frame[2], line);
    if (ready) {
        snprintf(line, sizeof(line), IPSTR, IP2STR(&addr.ip));
        draw_text(frame[3], line);
        int rssi = relay ? link_history_get_latest_wifi_rssi() : link_history_get_latest_halow_rssi();
        if (rssi < 0 && rssi >= -127) {
            snprintf(line, sizeof(line), "RSSI %d DBM", rssi);
            draw_text(frame[4], line);
        }
    }
    if (auth_is_ready()) {
        draw_text(frame[6], auth_password_is_set() ? "ADMIN SET" :
                  (ready ? "TAP BOOT TO PAIR" : "JOIN HALOW TO PAIR"));
    }
}

static void display_task(void *arg)
{
    const i2c_master_bus_config_t bus_config = {
        .i2c_port = I2C_NUM_0,
        .sda_io_num = DISPLAY_SDA,
        .scl_io_num = DISPLAY_SCL,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,
    };
    const i2c_device_config_t device_config = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .device_address = 0x3c,
        .scl_speed_hz = 100000,
    };
    const uint8_t init[] = {
        0, 0xae, 0xd5, 0x80, 0xa8, 0x3f, 0xd3, 0, 0x40, 0xa1, 0xc8,
        0xda, 0x12, 0x81, 0x70, 0xa4, 0xa6, 0x8d, 0x14, 0x20, 0x02,
    };
    i2c_master_bus_handle_t bus = NULL;
    i2c_master_dev_handle_t oled = NULL;
    esp_err_t err = i2c_new_master_bus(&bus_config, &bus);
    if (err == ESP_OK) err = i2c_master_probe(bus, device_config.device_address, 100);
    if (err == ESP_OK) err = i2c_master_bus_add_device(bus, &device_config, &oled);
    if (err == ESP_OK) err = i2c_master_transmit(oled, init, sizeof(init), 100);

    /* Only the framebuffer lives in PSRAM. I2C transfers still use an
     * internal stack buffer, and builds without PSRAM can use internal heap. */
    display_buffers_t *buffers = NULL;
    if (err == ESP_OK) {
        buffers = heap_caps_malloc_prefer(sizeof(*buffers), 2,
                                          MALLOC_CAP_8BIT | MALLOC_CAP_SPIRAM,
                                          MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
        if (buffers == NULL) {
            err = ESP_ERR_NO_MEM;
        }
    }
    bool first = true;
    bool was_pairing = false;
    atomic_store(&s_awake_until, now_seconds() + DISPLAY_IDLE_SECONDS);
    while (err == ESP_OK) {
        bool pairing = node_display_pairing_active();
        if (was_pairing && !pairing) {
            node_display_wake();
        }
        was_pairing = pairing;
        if (!first && !pairing && now_seconds() >= atomic_load(&s_awake_until)) {
            if (atomic_load(&s_visible)) {
                const uint8_t off[] = {0, 0xae};
                err = i2c_master_transmit(oled, off, sizeof(off), 100);
                atomic_store(&s_visible, false);
            }
            vTaskDelay(pdMS_TO_TICKS(500));
            continue;
        }
        build_frame(buffers->frame, arg);
        for (unsigned row = 0; row < ROWS && err == ESP_OK; ++row) {
            if (!first && memcmp(buffers->frame[row], buffers->previous[row], WIDTH) == 0) {
                continue;
            }
            const uint8_t cursor[] = {0, 0xb0 | row, 0, 0x10};
            uint8_t data[1 + WIDTH] = {0x40};
            memcpy(data + 1, buffers->frame[row], WIDTH);
            err = i2c_master_transmit(oled, cursor, sizeof(cursor), 100);
            if (err == ESP_OK) err = i2c_master_transmit(oled, data, sizeof(data), 100);
        }
        if (!atomic_load(&s_visible) && err == ESP_OK) {
            const uint8_t on[] = {0, 0xaf};
            err = i2c_master_transmit(oled, on, sizeof(on), 100);
            atomic_store(&s_visible, err == ESP_OK);
            atomic_store(&s_present, err == ESP_OK);
            if (first && err == ESP_OK) {
                printf("XIAO OLED ready on D6/D7\n");
            }
        }
        memcpy(buffers->previous, buffers->frame, sizeof(buffers->frame));
        first = false;
        vTaskDelay(pdMS_TO_TICKS(500));
    }
    atomic_store(&s_present, false);
    heap_caps_free(buffers);
    if (oled) i2c_master_bus_rm_device(oled);
    if (bus) i2c_del_master_bus(bus);
    vTaskDelete(NULL);
}

void node_display_start(gw_config_t *cfg)
{
    xTaskCreate(display_task, "node_display", GW_STACK_NODE_DISPLAY, cfg, 2, NULL);
}
