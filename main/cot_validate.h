#pragma once

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Pure decision logic pulled out of main/cot_relay.c so it's host-testable
 * without pulling in lwIP/esp_netif - same reasoning and pattern as
 * main/net_validate.h/main/dns_parse.h. Both functions here take already-
 * resolved addresses in host byte order as they sit in a struct in_addr's
 * s_addr (i.e. whatever cot_relay.c already extracted from IP_PKTINFO or
 * esp_netif_get_ip_info() before calling in) - neither touches a socket or
 * netif itself. */

/* Review finding F09 (design/PROJECT_REVIEW_2026-09-10.md): cot_relay.c's
 * socket binds INADDR_ANY:port, so it receives *any* UDP datagram addressed
 * to this port on either interface - not just ones actually sent to the
 * configured multicast group. Without this check, a plain unicast datagram
 * sent straight at this node's own IP:port would be picked up and faithfully
 * re-transmitted as multicast to the whole other side - an open relay, not
 * just a CoT forwarder. pktinfo_dest_addr is IP_PKTINFO's ipi_addr (the
 * packet's real destination, not the arrival interface - see cot_relay.c's
 * relay_task() for why ipi_addr, not ipi_ifindex, answers this question);
 * group_addr is the configured multicast group's address. Both as
 * struct in_addr.s_addr (network byte order throughout, so this is a plain
 * equality check - no byte-order conversion needed either side). */
bool cot_relay_dest_matches_group(uint32_t pktinfo_dest_addr, uint32_t group_addr);

/* Second line of defence against a forwarding loop (cot_relay.c's own
 * is_own_address() comment, behind IP_MULTICAST_LOOP being disabled in
 * cot_relay_start()): true if addr matches either of this node's two netif
 * addresses. 0 in netif_a_addr/netif_b_addr means "no address yet" (an
 * unconfigured interface, or esp_netif_get_ip_info() failing) and never
 * matches anything, including another 0 - an unconfigured interface must
 * never make every unaddressed/zero-source datagram look like a loopback. */
bool cot_relay_is_own_address(uint32_t addr, uint32_t netif_a_addr, uint32_t netif_b_addr);

#ifdef __cplusplus
}
#endif
