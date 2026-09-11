#include "cot_validate.h"

bool cot_relay_dest_matches_group(uint32_t pktinfo_dest_addr, uint32_t group_addr)
{
    return pktinfo_dest_addr == group_addr;
}

bool cot_relay_is_own_address(uint32_t addr, uint32_t netif_a_addr, uint32_t netif_b_addr)
{
    if (netif_a_addr != 0 && netif_a_addr == addr) {
        return true;
    }
    if (netif_b_addr != 0 && netif_b_addr == addr) {
        return true;
    }
    return false;
}
