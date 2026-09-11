#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Pure DNS-message parsing pulled out of main/dns_forward.c so it's
 * host-testable without pulling in lwIP/esp_netif - see main/net_validate.h
 * for the precedent this follows (Stage F review, design/ROADMAP.md, "F16"
 * regression suite work) and main/host_tests/test_dns_parse.c for the tests.
 * Neither function here has ever needed an ESP-IDF type, so unlike
 * net_validate.h there's no ESP_PLATFORM shim to carry - this header and its
 * .c file compile identically on the target and on a host gcc. */

/* Copies the single question (QNAME+QTYPE+QCLASS) out of a DNS message into
 * out, for later exact comparison between a query and its reply - RFC 5452
 * §9.2's third matching field alongside transaction ID and source
 * address:port. Deliberately narrow: rejects (returns false on) compression
 * pointers in the question section, which a well-formed query never uses
 * (there is nothing earlier in the message to point at) and a well-formed
 * reply's echoed question normally doesn't either - treating either as
 * malformed here is a bounded simplification for a forwarder, not a general
 * DNS parser, and fails closed (no match) rather than mis-parsing. */
bool dns_extract_question(const uint8_t *msg, size_t msg_len, uint8_t *out, size_t out_cap,
                           size_t *out_len);

/* Rejects anything shorter than a DNS header (RFC 1035 §4.1.1 - review
 * finding F04's "messages as short as two bytes are accepted" gap,
 * design/PROJECT_REVIEW_2026-09-10.md) and enforces the QR bit matches which
 * direction this message arrived from: a leaf's query must have QR=0, an
 * upstream reply must have QR=1. Guards against a reflected/injected "reply"
 * that is actually a query shape, or vice versa. */
bool dns_header_valid(size_t len, const uint8_t *buf, bool expect_response);

#ifdef __cplusplus
}
#endif
