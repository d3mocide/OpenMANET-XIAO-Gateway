#!/bin/sh
# Configure one leaf-facing HaLow AP on stock OpenMANET.
set -eu
export LC_ALL=C

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

usage() {
    printf 'Usage: %s [--check | SSID]\n' "$0"
}

check_only=0
ssid=OpenMANET-XIAO
case "${1-}" in
    --check) check_only=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) usage >&2; exit 2 ;;
    '') ;;
    *) ssid=$1 ;;
esac
[ "$#" -le 1 ] || fail "Run with --help for usage."
[ "${#ssid}" -le 32 ] || fail "The SSID must be 1–32 bytes."

for tool in uci iw ubus jsonfilter wifi; do
    command -v "$tool" >/dev/null || fail "Run this helper on the OpenMANET Pi ($tool is missing)."
done

radio=$(uci show wireless | sed -n "s/^wireless\.\([A-Za-z0-9_]*\)\.type='morse'$/\1/p")
case "$radio" in
    ''|*'
'*) fail "Expected exactly one Morse HaLow radio. See the manual setup guide." ;;
esac
[ "$(uci -q get "wireless.$radio.country")" = US ] ||
    fail "Set the Morse radio to the US country profile to match this XIAO build."

mesh_section=
for iface in $(uci show wireless | sed -n "s/^wireless\.\([A-Za-z0-9_]*\)=wifi-iface$/\1/p"); do
    [ "$(uci -q get "wireless.$iface.device" || true)" = "$radio" ] || continue
    [ "$(uci -q get "wireless.$iface.disabled" || true)" != 1 ] || continue
    mode=$(uci -q get "wireless.$iface.mode" || true)
    if [ "$mode" = mesh ]; then
        mesh_section=$iface
    elif [ "$mode" = ap ]; then
        case "$(uci -q get "wireless.$iface.encryption" || true)" in
            sae|owe|none)
                printf 'Existing HaLow AP: %s (%s)\n' "$(uci get "wireless.$iface.ssid")" "$radio"
                printf 'Reuse it for the XIAO and verify its client network offers DHCP.\n'
                exit 0 ;;
        esac
        fail "An existing HaLow AP uses a different security mode. Review it in OpenWrt."
    fi
done

[ -n "$mesh_section" ] || fail "No HaLow AP or configured Morse mesh interface was found."
network=ahwlan
[ "$(uci -q get "dhcp.$network.interface" || true)" = "$network" ] &&
    [ "$(uci -q get "dhcp.$network.ignore" || true)" != 1 ] ||
    fail "The MeshGate client network needs DHCP before adding a leaf AP."

if [ "$check_only" -eq 1 ]; then
    printf 'MeshGate detected on %s. No leaf AP is configured for DHCP network %s.\n' "$radio" "$network"
    exit 0
fi

[ -z "$(uci changes wireless)" ] || fail "Resolve pending wireless changes before running the helper."
section=xiao_leaf
if uci -q get "wireless.$section" >/dev/null; then
    fail "Wireless section $section already exists. Review it in OpenWrt."
fi

printf 'Add SAE HaLow AP "%s" on %s using the existing mesh channel. HaLow will briefly restart.\n' "$ssid" "$radio"
[ -t 0 ] || fail "Run interactively over wired SSH or from the Pi console."
terminal=$(stty -g)
trap 'stty "$terminal"' EXIT
trap 'exit 1' HUP INT TERM
printf 'New leaf AP passphrase (8–63 characters): '
stty -echo
IFS= read -r key
stty "$terminal"
trap - EXIT HUP INT TERM
printf '\n'
[ "${#key}" -ge 8 ] && [ "${#key}" -le 63 ] || fail "Use a passphrase of 8–63 bytes."

rollback() {
    uci -q revert "wireless.$section" || true
    if uci -q get "wireless.$section" >/dev/null; then
        uci delete "wireless.$section" &&
            uci commit wireless &&
            wifi reload "$radio" ||
            printf 'Automatic rollback failed. Check the %s wireless section on the Pi.\n' "$section" >&2
    fi
}

if ! { uci set "wireless.$section=wifi-iface" &&
       uci set "wireless.$section.device=$radio" &&
       uci set "wireless.$section.network=$network" &&
       uci set "wireless.$section.mode=ap" &&
       uci set "wireless.$section.ssid=$ssid" &&
       uci set "wireless.$section.encryption=sae" &&
       uci set "wireless.$section.key=$key" &&
       uci commit wireless; }; then
    rollback
    fail "Could not save the leaf AP."
fi
unset key

if wifi reload "$radio"; then
    for attempt in $(seq 1 25); do
        status=$(ubus call network.wireless status) || status=
        ap_ifname=$(printf '%s' "$status" | jsonfilter -e "@.$radio.interfaces[@.section=\"$section\"].ifname" || true)
        mesh_ifname=$(printf '%s' "$status" | jsonfilter -e "@.$radio.interfaces[@.section=\"$mesh_section\"].ifname" || true)
        if [ -n "$ap_ifname" ] && [ -n "$mesh_ifname" ] &&
           iw dev "$ap_ifname" info | grep -q '^[[:space:]]*type AP$' &&
           iw dev "$mesh_ifname" info | grep -q '^[[:space:]]*type mesh point$'; then
            printf 'HaLow AP "%s" is up on %s alongside mesh interface %s.\n' "$ssid" "$ap_ifname" "$mesh_ifname"
            printf 'Set the XIAO to client, SAE and DHCP.\n'
            exit 0
        fi
        sleep 1
    done
fi

rollback
fail "The leaf AP and mesh did not come up together. Check the Pi wireless logs."
