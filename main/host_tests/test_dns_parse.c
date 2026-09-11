/* Host-side regression tests for main/dns_parse.c - review findings F04/F05
 * (design/PROJECT_REVIEW_2026-09-10.md): "messages as short as two bytes are
 * accepted" and the oversize-reply truncation handling in dns_forward.c that
 * dns_header_valid()/dns_extract_question() jointly gate. Compiles and runs
 * on the development machine/CI runner, not the target - no ESP-IDF
 * toolchain, no hardware. Same RUN()-macro "framework" as
 * test_net_validate.c in this directory - see that file's own top comment.
 *
 * Build and run: see .github/workflows/host-tests.yml's "host-tests" job.
 */
#include <stdio.h>
#include <string.h>

#include "dns_parse.h"

static int g_failures = 0;
static int g_total = 0;

#define RUN(name, cond)                                                    \
    do {                                                                   \
        g_total++;                                                        \
        if (cond) {                                                       \
            printf("  ok   %s\n", name);                                  \
        } else {                                                          \
            printf("  FAIL %s (%s:%d)\n", name, __FILE__, __LINE__);      \
            g_failures++;                                                 \
        }                                                                 \
    } while (0)

static void test_dns_header_valid(void)
{
    printf("dns_header_valid()\n");

    /* buf[2]'s top bit is QR - the rest of the header is irrelevant to this
     * function, so it's left zeroed throughout. */
    uint8_t query[12] = { 0 };   /* QR=0 */
    uint8_t response[12] = { 0 };
    response[2] = 0x80; /* QR=1 */

    RUN("a well-formed query header, expecting a query -> valid",
        dns_header_valid(sizeof(query), query, /*expect_response=*/false));
    RUN("a well-formed query header, expecting a response -> rejected",
        !dns_header_valid(sizeof(query), query, /*expect_response=*/true));
    RUN("a well-formed response header, expecting a response -> valid",
        dns_header_valid(sizeof(response), response, /*expect_response=*/true));
    RUN("a well-formed response header, expecting a query -> rejected",
        !dns_header_valid(sizeof(response), response, /*expect_response=*/false));

    /* F04's own regression case: something far shorter than a DNS header
     * must never be treated as valid, in either direction - the length check
     * has to run before the QR-bit read even looks at buf[2]. */
    uint8_t tiny[2] = { 0 };
    RUN("a 2-byte message -> rejected regardless of expect_response (query)",
        !dns_header_valid(sizeof(tiny), tiny, /*expect_response=*/false));
    RUN("a 2-byte message -> rejected regardless of expect_response (response)",
        !dns_header_valid(sizeof(tiny), tiny, /*expect_response=*/true));
    RUN("a zero-length message -> rejected",
        !dns_header_valid(0, query, /*expect_response=*/false));
    uint8_t eleven[11] = { 0 };
    RUN("11 bytes (one short of a full header) -> rejected",
        !dns_header_valid(sizeof(eleven), eleven, /*expect_response=*/false));
}

/* Builds a minimal DNS message: 12-byte header (qdcount taken from
 * has_question) followed by the question section bytes given verbatim (so
 * a malformed question can be constructed directly by the caller). Returns
 * the total length written into buf. */
static size_t build_msg(uint8_t *buf, bool has_question, const uint8_t *question,
                         size_t question_len)
{
    memset(buf, 0, 12);
    buf[4] = 0;
    buf[5] = has_question ? 1 : 0; /* QDCOUNT */
    memcpy(buf + 12, question, question_len);
    return 12 + question_len;
}

static void test_dns_extract_question(void)
{
    printf("dns_extract_question()\n");

    uint8_t out[64];
    size_t out_len;

    /* "abc" (a single 3-byte label), root-terminated, QTYPE=0x0001 (A),
     * QCLASS=0x0001 (IN) - 3+1+1+2+2 = 9 bytes. */
    uint8_t q_abc[] = { 3, 'a', 'b', 'c', 0, 0x00, 0x01, 0x00, 0x01 };
    uint8_t msg[128];
    size_t len = build_msg(msg, true, q_abc, sizeof(q_abc));
    RUN("a simple single-label question extracts cleanly",
        dns_extract_question(msg, len, out, sizeof(out), &out_len) && out_len == sizeof(q_abc) &&
            memcmp(out, q_abc, sizeof(q_abc)) == 0);

    /* "example.com" - two labels. */
    uint8_t q_example_com[] = { 7,   'e', 'x', 'a', 'm', 'p', 'l', 'e', 3, 'c', 'o',
                                 'm', 0,   0x00, 0x0C, 0x00, 0x01 }; /* QTYPE=PTR, QCLASS=IN */
    len = build_msg(msg, true, q_example_com, sizeof(q_example_com));
    RUN("a two-label question extracts cleanly",
        dns_extract_question(msg, len, out, sizeof(out), &out_len) &&
            out_len == sizeof(q_example_com) && memcmp(out, q_example_com, sizeof(q_example_com)) == 0);

    /* The root domain itself: just the root label, no preceding labels. */
    uint8_t q_root[] = { 0, 0x00, 0x01, 0x00, 0x01 };
    len = build_msg(msg, true, q_root, sizeof(q_root));
    RUN("the root domain (empty QNAME) extracts cleanly",
        dns_extract_question(msg, len, out, sizeof(out), &out_len) && out_len == sizeof(q_root) &&
            memcmp(out, q_root, sizeof(q_root)) == 0);

    RUN("a message shorter than a DNS header -> rejected",
        !dns_extract_question(msg, 11, out, sizeof(out), &out_len));

    /* QDCOUNT = 0 - a header claiming no question at all. */
    len = build_msg(msg, false, q_abc, sizeof(q_abc));
    RUN("QDCOUNT=0 -> rejected even though question bytes follow",
        !dns_extract_question(msg, len, out, sizeof(out), &out_len));

    /* Compression pointer (top two bits of the length byte set) as the very
     * first label - a well-formed query never uses one here (nothing earlier
     * in the message to point at), so this must fail closed. */
    uint8_t q_pointer[] = { 0xC0, 0x0C, 0x00, 0x01, 0x00, 0x01 };
    len = build_msg(msg, true, q_pointer, sizeof(q_pointer));
    RUN("a compression pointer as the first label -> rejected",
        !dns_extract_question(msg, len, out, sizeof(out), &out_len));

    /* A label length RFC 1035 forbids (>63). */
    uint8_t q_long_label[66];
    q_long_label[0] = 64; /* one over the limit */
    memset(q_long_label + 1, 'a', 64);
    q_long_label[65] = 0; /* never reached, but keeps the buffer well-formed */
    len = build_msg(msg, true, q_long_label, sizeof(q_long_label));
    RUN("a 64-byte label (one over RFC 1035's 63-byte limit) -> rejected",
        !dns_extract_question(msg, len, out, sizeof(out), &out_len));

    /* A label that claims more bytes than the message actually has left. */
    uint8_t q_truncated_label[] = { 10, 'a', 'b', 'c' }; /* claims 10, only 3 follow */
    len = build_msg(msg, true, q_truncated_label, sizeof(q_truncated_label));
    RUN("a label running off the end of the message -> rejected",
        !dns_extract_question(msg, len, out, sizeof(out), &out_len));

    /* A well-formed QNAME with no room left for QTYPE/QCLASS afterward. */
    uint8_t q_no_type_class[] = { 3, 'a', 'b', 'c', 0 }; /* root label, then nothing */
    len = build_msg(msg, true, q_no_type_class, sizeof(q_no_type_class));
    RUN("a QNAME with no trailing QTYPE/QCLASS -> rejected",
        !dns_extract_question(msg, len, out, sizeof(out), &out_len));

    /* out_cap smaller than the real question. */
    len = build_msg(msg, true, q_example_com, sizeof(q_example_com));
    RUN("out_cap smaller than the question -> rejected, not silently truncated",
        !dns_extract_question(msg, len, out, sizeof(q_example_com) - 1, &out_len));
    RUN("out_cap exactly the question's size -> still succeeds",
        dns_extract_question(msg, len, out, sizeof(q_example_com), &out_len) &&
            out_len == sizeof(q_example_com));
}

int main(void)
{
    test_dns_header_valid();
    test_dns_extract_question();

    printf("\n%d/%d passed\n", g_total - g_failures, g_total);
    return g_failures == 0 ? 0 : 1;
}
