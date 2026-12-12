#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#include "log_buffer.h"

#include "esp_heap_caps.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"

/* Enough for a few hundred lines, which covers
 * boot plus a couple of reconnect cycles - the window that actually explains a
 * bring-up failure. */
#define LOG_RING_SIZE 6144

/* Bound on one formatted log line. Longer lines are truncated into the ring
 * (they still reach the console in full). */
#define LOG_LINE_MAX 256

static char *s_ring;
static size_t s_head = 0;  /* next write position */
/* Valid byte count, capped at LOG_RING_SIZE once the ring is full. Not a
 * "did we ever wrap" bool: appends land at s_head in LOG_LINE_MAX-sized
 * (<=256B) chunks, so a run of writes can bring s_head back to exactly 0
 * (a full lap) without any single append straddling the end - the case a
 * wrap-detecting bool misses. Confirmed with 24 writes of 256 bytes
 * (24*256 == LOG_RING_SIZE): s_head lands on 0, no append ever crossed the
 * boundary, so a bool never flips and a completely full ring reads back as
 * empty. Review finding F17, design/PROJECT_REVIEW_2026-09-10.md. */
static size_t s_count = 0;
static SemaphoreHandle_t s_lock = NULL;
static vprintf_like_t s_next = NULL;

/* Static, not a local in log_vprintf(), and guarded by s_lock.
 *
 * This hook is installed with esp_log_set_vprintf(), so it runs on whatever
 * task called ESP_LOGx - every task in the firmware, including ones with very
 * little stack to spare. As a local, this array put LOG_LINE_MAX bytes on all
 * of their stacks for the duration of every log call, on top of the vsnprintf
 * frame below it and the console handler's own vprintf above it. 256 bytes is
 * ~9% of the 2816-byte "sys_evt" event loop task, which is the task this
 * project has already overflowed once (see datapath_task() in app_main.c) -
 * a tax worth not paying anywhere, but especially not there.
 *
 * Safe as shared state only because every access below happens inside the
 * s_lock critical section, which is also what serialises the ring itself. */
static char s_line[LOG_LINE_MAX];

static void ring_append(const char *data, size_t len)
{
    if (len >= LOG_RING_SIZE) {
        /* Keep only the tail - it's the most recent. */
        data += len - (LOG_RING_SIZE - 1);
        len = LOG_RING_SIZE - 1;
    }

    size_t first = LOG_RING_SIZE - s_head;
    if (first > len) {
        first = len;
    }
    memcpy(s_ring + s_head, data, first);
    if (len > first) {
        memcpy(s_ring, data + first, len - first);
    }
    s_head = (s_head + len) % LOG_RING_SIZE;
    s_count = (s_count + len > LOG_RING_SIZE) ? LOG_RING_SIZE : s_count + len;
}

static int log_vprintf(const char *fmt, va_list args)
{
    /* Format once for the console via the original handler. The va_list is
     * consumed by that call, so the copy for the ring has to be taken first. */
    va_list ring_args;
    va_copy(ring_args, args);

    int written = s_next ? s_next(fmt, args) : vprintf(fmt, args);

    /* Never block a logging call on the lock: logging happens from every task
     * including time-sensitive ones, and dropping a line from the in-RAM copy
     * is far cheaper than stalling the caller. The console output above has
     * already happened either way.
     *
     * Nothing in here logs, which is what keeps this from recursing back into
     * itself through esp_log.
     *
     * Formatting moved inside the lock along with s_line. It costs a slightly
     * longer hold - vsnprintf rather than just a memcpy - in exchange for
     * keeping LOG_LINE_MAX off the caller's stack (see s_line above). It also
     * means a line that loses the lock is no longer formatted just to be
     * thrown away. The only other holder is log_buffer_read(), which takes it
     * with a 100 ms timeout and does a bounded memcpy, so the longer hold
     * can't deadlock or stall /api/log. */
    if (s_lock != NULL && xSemaphoreTake(s_lock, 0) == pdTRUE) {
        int n = vsnprintf(s_line, sizeof(s_line), fmt, ring_args);
        if (n > 0) {
            size_t len = ((size_t)n < sizeof(s_line)) ? (size_t)n : sizeof(s_line) - 1;
            ring_append(s_line, len);
        }
        xSemaphoreGive(s_lock);
    }
    va_end(ring_args);

    return written;
}

esp_err_t log_buffer_init(void)
{
    if (s_lock != NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    s_ring = heap_caps_malloc_prefer(LOG_RING_SIZE, 2,
                                    MALLOC_CAP_8BIT | MALLOC_CAP_SPIRAM,
                                    MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    if (s_ring == NULL) {
        return ESP_ERR_NO_MEM;
    }
    s_lock = xSemaphoreCreateMutex();
    if (s_lock == NULL) {
        heap_caps_free(s_ring);
        s_ring = NULL;
        return ESP_ERR_NO_MEM;
    }

    /* esp_log_set_vprintf returns the previous handler; chaining to it rather
     * than to vprintf() directly keeps whatever else may be installed working
     * (and keeps the serial console fed). */
    s_next = esp_log_set_vprintf(log_vprintf);
    return ESP_OK;
}

size_t log_buffer_read(char *out, size_t out_size)
{
    if (out == NULL || out_size == 0) {
        return 0;
    }
    out[0] = '\0';
    if (s_lock == NULL || xSemaphoreTake(s_lock, pdMS_TO_TICKS(100)) != pdTRUE) {
        return 0;
    }

    size_t available = s_count;
    size_t start = (s_count == LOG_RING_SIZE) ? s_head : 0; /* oldest byte */

    /* Drop the oldest if the caller's buffer is smaller than what we hold. */
    if (available > out_size - 1) {
        size_t drop = available - (out_size - 1);
        start = (start + drop) % LOG_RING_SIZE;
        available -= drop;
    }

    size_t first = LOG_RING_SIZE - start;
    if (first > available) {
        first = available;
    }
    memcpy(out, s_ring + start, first);
    if (available > first) {
        memcpy(out + first, s_ring, available - first);
    }
    out[available] = '\0';

    xSemaphoreGive(s_lock);
    return available;
}

size_t log_buffer_capacity(void)
{
    return LOG_RING_SIZE;
}
