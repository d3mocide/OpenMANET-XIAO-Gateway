#include "dns_parse.h"

#include <string.h>

bool dns_extract_question(const uint8_t *msg, size_t msg_len, uint8_t *out, size_t out_cap,
                           size_t *out_len)
{
    if (msg_len < 12) {
        return false;
    }
    uint16_t qdcount = ((uint16_t)msg[4] << 8) | msg[5];
    if (qdcount < 1) {
        return false;
    }

    size_t start = 12;
    size_t pos = start;
    for (;;) {
        if (pos >= msg_len) {
            return false; /* ran off the end mid-label */
        }
        uint8_t label_len = msg[pos];
        if (label_len == 0) {
            pos++;
            break; /* root label */
        }
        if ((label_len & 0xC0) != 0 || label_len > 63) {
            return false; /* compression pointer, or a length RFC 1035 forbids */
        }
        pos += 1 + (size_t)label_len;
        if (pos > msg_len) {
            return false;
        }
    }
    if (pos + 4 > msg_len) {
        return false; /* no room for QTYPE+QCLASS */
    }
    pos += 4;

    size_t qlen = pos - start;
    if (qlen > out_cap) {
        return false;
    }
    memcpy(out, msg + start, qlen);
    *out_len = qlen;
    return true;
}

bool dns_header_valid(size_t len, const uint8_t *buf, bool expect_response)
{
    if (len < 12) {
        return false;
    }
    bool qr = (buf[2] & 0x80) != 0;
    return qr == expect_response;
}
