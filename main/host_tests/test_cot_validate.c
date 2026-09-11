/* Host-side regression tests for main/cot_validate.c - review finding F09
 * (design/PROJECT_REVIEW_2026-09-10.md): without cot_relay_dest_matches_group()'s
 * check, main/cot_relay.c's INADDR_ANY-bound socket was an open relay - any
 * unicast datagram addressed straight at this node's own IP:port got
 * faithfully re-transmitted as multicast to the whole other side. Compiles
 * and runs on the development machine/CI runner, not the target - no
 * ESP-IDF toolchain, no hardware. Same RUN()-macro "framework" as
 * test_net_validate.c in this directory - see that file's own top comment.
 *
 * Build and run: see .github/workflows/host-tests.yml's "host-tests" job.
 */
#include <stdio.h>

#include "cot_validate.h"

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

/* Real project default: 224.10.10.1, the CoT well-known multicast group -
 * used as the "group_addr" side throughout, same way test_net_validate.c
 * uses this project's real default subnets rather than arbitrary numbers. */
#define COT_GROUP 0xE00A0A01u /* 224.10.10.1 in host-order for test purposes -
                                * cot_relay_dest_matches_group() is a plain
                                * equality check, so byte order doesn't
                                * actually matter as long as both sides agree. */

static void test_dest_matches_group(void)
{
    printf("cot_relay_dest_matches_group()\n");

    RUN("a datagram addressed to the configured group -> matches",
        cot_relay_dest_matches_group(COT_GROUP, COT_GROUP));

    /* The F09 regression case itself: a unicast datagram addressed straight
     * at this node's own IP, not the multicast group - must not match. */
    uint32_t node_own_ip = 0xAC105001u; /* 172.16.80.1, an arbitrary node address */
    RUN("a unicast datagram addressed to the node's own IP -> does not match",
        !cot_relay_dest_matches_group(node_own_ip, COT_GROUP));

    /* A different multicast group sharing the same port. */
    uint32_t other_group = 0xE00A0A02u; /* 224.10.10.2 */
    RUN("a different multicast group -> does not match",
        !cot_relay_dest_matches_group(other_group, COT_GROUP));

    RUN("the broadcast address -> does not match",
        !cot_relay_dest_matches_group(0xFFFFFFFFu, COT_GROUP));
    RUN("the zero address -> does not match a real group",
        !cot_relay_dest_matches_group(0x00000000u, COT_GROUP));
}

static void test_is_own_address(void)
{
    printf("cot_relay_is_own_address()\n");

    uint32_t netif_a = 0xAC103201u; /* 172.16.50.1 - SoftAP side, this project's real default */
    uint32_t netif_b = 0xAC103C01u; /* 172.16.60.1 - HaLow AP side, this project's real default */

    RUN("matches netif A -> own address",
        cot_relay_is_own_address(netif_a, netif_a, netif_b));
    RUN("matches netif B -> own address",
        cot_relay_is_own_address(netif_b, netif_a, netif_b));
    RUN("matches neither -> not an own address",
        !cot_relay_is_own_address(0xC0A80101u /* 192.168.1.1 */, netif_a, netif_b));

    /* The "unconfigured interface" gap: get_netif_addr() failing leaves the
     * resolved address at 0 (cot_relay.c's own is_own_address() comment) -
     * 0 must never be treated as a real, matchable own address, even if the
     * datagram itself somehow carries a 0 source. */
    RUN("netif A unresolved (0) and addr is also 0 -> not treated as a match",
        !cot_relay_is_own_address(0x00000000u, 0x00000000u, netif_b));
    RUN("both netifs unresolved (0) -> nothing can match",
        !cot_relay_is_own_address(netif_a, 0x00000000u, 0x00000000u));
    RUN("only netif B configured, addr matches it -> own address",
        cot_relay_is_own_address(netif_b, 0x00000000u, netif_b));
}

int main(void)
{
    test_dest_matches_group();
    test_is_own_address();

    printf("\n%d/%d passed\n", g_total - g_failures, g_total);
    return g_failures == 0 ? 0 : 1;
}
