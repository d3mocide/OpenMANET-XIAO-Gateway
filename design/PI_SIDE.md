# Pi-side reference

What the XIAO gateway has to interoperate with. Everything the firmware assumes about the other
end of the HaLow link lives here.

Two categories, kept strictly separate: **confirmed** (traceable to OpenMANET source or to a
verified statement) and **still to verify** (needs five minutes on a real node). Cite the source
whenever you move an item from the second list to the first.

- Companion docs: [`ROADMAP.md`](ROADMAP.md) (status and what's next),
  [`HARDWARE.md`](HARDWARE.md) (the XIAO side, and the bring-up runbook)
- **Last updated:** 2026-12-08

## The link, in one paragraph

The Pi runs a real HaLow node *and* the Pi↔XIAO link is itself HaLow. The design assumes the Pi's
HaLow radio presents an **AP**; the XIAO's HaLow radio associates to it as a **station**. Both the
Pi and the XIAO separately run their own local 2.4 GHz Wi-Fi AP for directly-attached clients. So
traffic flows **client → Wi-Fi → XIAO → HaLow → Pi → Wi-Fi → client**, in both directions.

**The fresh 1.8.1 Pi image starts a HaLow infrastructure AP before running the wizard.**
The wizard reserves HaLow for mesh. See below for the direct-link bench test and the
management-layer restrictions to account for in a downstream profile.

The XIAO does not participate in `bat0` itself — it only holds an uplink IP into the mesh.

## Confirmed from OpenMANET source

- **Backbone radio (HaLow, external module):** genuine **802.11s mesh point** mode, not a simple
  AP. `MorseMicro/morse-feed` ships `hostapd_s1g` / `wpa_supplicant_s1g` (mesh-capable forks) plus
  `openmanet_mesh11sd`, a daemon (based on upstream `mesh11sd`) that live-tunes 802.11s mesh
  parameters via the mesh interface after it is already up, because many of them cannot be set
  until the interface exists.
- **L2 mesh routing:** `OpenMANET/packages/routing/` contains `batman-adv`, `batctl` and `alfred`.
  This is the standard "batman-adv over 802.11s" pattern: the 802.11s mesh interfaces form `bat0`
  on every Pi, giving one flat, bridged L2 broadcast domain across the whole backbone — which is
  exactly why multicast (ATAK CoT) works across multiple hops without extra plumbing.
- **Client-facing access:** Pi boards' onboard 2.4 GHz Wi-Fi runs **AP mode only** for locally
  attached clients, bridged into `bat0`.
- **`openmanetd`** (Go daemon on every Pi) handles batman-adv gateway detection/advertisement,
  DHCP server config and static leases, interface/traffic monitoring, a gRPC/HTTP API + React UI,
  and GPS/gpsd integration that **already publishes NMEA and Cursor-on-Target**. CoT is a
  first-class citizen on this mesh already, which is good news for the XIAO's application layer.
  There is no existing "lightweight client/sensor node" mode in `openmanetd` — every current node
  is a full Pi.
- **Same silicon on the HaLow side:** a Pi's WM6108 HaLow HAT and the XIAO's HaLow module are both
  **Morse Micro MM6108**. PHY/MAC behaviour, channel plan and regulatory config line up directly;
  the two ends differ only in host stack (Linux mac80211/hostapd on the Pi vs. Morse's embedded SDK
  on the XIAO). The Seeed WM1302 Pi HAT serves as the carrier for the Wio-WM6108 card, which
  provides the Pi's single HaLow radio over SPI. [OpenMANET Raspberry Pi hardware guide](https://openmanet.github.io/docs/hardware/raspberry-pi)
- **The module match is exact, not just same-family.** User-confirmed 2026-08-16: this specific
  Pi's HaLow HAT and the XIAO's HaLow module are both literally **Quectel FGH100M-H** — the same
  part, not just "both Morse Micro MM6108" in the abstract. This meaningfully derisks item 3 below:
  the FGH100M-H is the **-H** variant, whose BCF (`bcf_fgh100mhaamd.bin`) only carries real
  calibration for **US** (see `HARDWARE.md` "Regulatory domain" — the non-`-H` FGH100M has separate
  EU/JP BCFs, this part doesn't). So this Pi's regulatory domain isn't merely *supposed* to be US to
  match the XIAO, it's **hardware-incapable of being anything else that actually works** — a non-US
  `country` setting in `openmanetd` would hit the same silent, empty-calibration failure mode
  documented for the XIAO side, not a working alternate region. One less thing to chase if the AP
  workaround in item 0 doesn't pan out for some other reason.
- **ESP32 HaLow cannot do STA-to-STA direct links** (confirmed by Morse's own team). This is why
  the Pi-side AP requirement is not optional.
- **HaLow has no WPA2-PSK.** Verified against the real `morsemicro/halow` SDK source rather than
  its docs: `enum mmwlan_security_type` in `mmwlan.h` defines only `MMWLAN_OPEN`, `MMWLAN_OWE` and
  `MMWLAN_SAE`. The real option set is **open / OWE / SAE**. Early drafts of this project's design
  said "open / WPA2-PSK / WPA3-SAE", which was wrong.
- **openmanetd's own config API can select an encryption mode the XIAO can never use, and won't stop
  you.** Confirmed by reading `openmanet.wifi_config.v1`'s `wifi_config.proto`
  (`github.com/OpenMANET/protobufs`, fetched 2026-08-16): `RadioSettings.encryption` is a
  `WifiEncryption` enum with `SAE`, `PSK2`, `PSK`, `PSK_MIXED`, `NONE` and `OWE` as options - `PSK2`/
  `PSK`/`PSK_MIXED` are all WPA(2)-PSK variants, none of which the XIAO's Morse SDK can associate
  with (see the point above). The API doesn't validate that against the radio's actual PHY, so a Pi
  HaLow radio configured with `PSK2` will simply never be joinable by this firmware - indistinguishable
  from a regulatory-domain or antenna problem from the XIAO's side. **The Pi's HaLow AP radio must be
  set to `SAE`, `OWE`, or `NONE`.**
- **A single HaLow radio on the Pi is one `WifiMode`, not a combination.** Also from
  `wifi_config.proto`: `RadioSettings.mode` is a `WifiMode` enum - `AP` / `Mesh` / `STA` / `Adhoc` /
  `Monitor` - and the message carries separate `ssid` ("SSID (network name)") and `mesh_id` ("Mesh ID
  (only for mesh-mode radios)") fields used depending on which mode is selected. `ListRadios` can
  return more than one physical radio per device (example IDs `radio0`/`radio1`/`radio2` in the
  service definition), so a Pi with two HaLow radios can dedicate one to `Mesh` (the 802.11s backbone
  to other Pis) and the other to `AP` (for XIAO leaf nodes) - but one radio's `RadioSettings` cannot
  be both at once through this API. **If a Pi has only one HaLow radio and it's set to `Mesh` mode,
  there is no AP for the XIAO's STA to associate to at all** - `gwcfg-scan` finds nothing, which is
  the first thing to check before suspecting the regulatory domain or hardware. This sharpens item 4
  below rather than answering it: it shows the *config model* is one-mode-per-radio, not whether a
  given Pi's driver/hardware can run AP+Mesh concurrently on one radio. The CM4 bench
  verified concurrent interfaces on one channel. [MeshGate bench result](#meshgate-with-a-leaf-facing-ap)

## OpenMANET 1.8.1 baseline

`d3mocide/firmware-downstream` branch `24.10` is at `641b69d`, the commit tagged `1.8.1` upstream. The
published Pi images supply the firmware baseline. The release lists `openmanetd` 1.4.0, whose
release source confirms three management-layer restrictions. [Firmware 1.8.1 release](https://github.com/OpenMANET/firmware/releases/tag/1.8.1)

- The setup wizard excludes HaLow from client AP setup, and Wireless Settings hides the mode
  selector for S1G radios. [Setup AP selection](https://github.com/OpenMANET/openmanetd/blob/dc2e0bd356e037012acd5d11f6283b026ddfde0f/frontend/src/pages/setup/StepAPs.jsx#L52-L56) · [Wireless mode selector](https://github.com/OpenMANET/openmanetd/blob/dc2e0bd356e037012acd5d11f6283b026ddfde0f/frontend/src/pages/SettingsWireless.jsx#L459-L468)
- The radio settings API rejects an explicit AP mode for `type=morse` devices.
  [Radio settings handler](https://github.com/OpenMANET/openmanetd/blob/dc2e0bd356e037012acd5d11f6283b026ddfde0f/internal/openmanet/server/handlers/wifi_config.go#L316-L333)
- The setup wizard's wireless reset deletes manually configured non-mesh interfaces on Morse
  radios. [Setup wireless reset](https://github.com/OpenMANET/openmanetd/blob/dc2e0bd356e037012acd5d11f6283b026ddfde0f/internal/openmanet/server/handlers/setup_phases.go#L121-L148)
- The packages feed pinned by the firmware has an OpenWrt path for Morse AP interfaces. Its netifd
  script creates the AP and invokes `hostapd_s1g`. This is the path to exercise on the Pi.
  [Morse netifd script](https://github.com/OpenMANET/packages/blob/22fef8b2ec3346ba2857dd06de438931cf49dd66/morse-micro/netifd-morse/lib/netifd/wireless/morse.sh#L598-L611)

## Set up a XIAO leaf with OpenMANET

Use the stock OpenMANET 1.8.1 image for your Pi and a XIAO build with the DHCP startup fix.
The tested combination is the `rpi4-mm6108-spi` image on a CM4 with the WM1302 HAT and Wio-WM6108.
Keep wired SSH access to the Pi while configuring wireless. The XIAO joins an infrastructure
HaLow AP as a station.

### LuCI companion package

The [XIAO Gateways LuCI package](../packages/luci-app-xiao-gateway) adds **Services → XIAO
Gateways** to stock OpenMANET. Use it to inspect a configured HaLow AP, match associated
stations to Pi DHCP leases, or add a leaf-facing SAE AP alongside an active Morse mesh
interface. Installation does not apply wireless changes. The **Add and apply** action
uses LuCI's checked apply, which rolls back if it cannot confirm management connectivity.
Verify both wireless interfaces and a leaf association after applying.
Once the leaf has a DHCP lease, the same LuCI page can enroll it and rename it
over HaLow. Follow the [enrollment steps](../packages/luci-app-xiao-gateway/README.md#enroll-and-manage-a-xiao).

### 1. Find or create the Pi's HaLow AP

- **Fresh Pi image:** Before running the OpenMANET wizard, the tested CM4 image already
  serves a US HaLow AP with SAE and LAN DHCP. Use `iw dev` and the Pi's wireless settings to
  identify the Morse AP SSID and its key. The wired LAN starts at `10.41.254.1`.
- **Configured MeshGate:** Keep your mesh profile. The wizard configures the Morse interface
  as an 802.11s mesh point. Add a second wireless interface in OpenWrt for the XIAO leaves.
  The AP has its own SSID and SAE passphrase and shares the mesh radio's existing channel.
  Find the current wired management address before making changes. On the tested MeshGate
  it was `10.41.0.1` on the client side.

The [leaf AP helper](../scripts/configure-openmanet-leaf.sh) runs on the Pi over SSH or from
its local console. Copy it from this repository using the Pi's wired management address.
The example uses the address from the configured MeshGate bench.

```sh
scp -O scripts/configure-openmanet-leaf.sh root@10.41.0.1:/tmp/
ssh -t root@10.41.0.1 'sh /tmp/configure-openmanet-leaf.sh --check'
ssh -t root@10.41.0.1 'sh /tmp/configure-openmanet-leaf.sh MANET-PI-XIAO'
```

`--check` inspects the configuration without making changes. The helper reuses a configured
HaLow AP if one is present. On a MeshGate with a mesh-only Morse radio, it prompts for an
SAE passphrase, adds an AP on the existing mesh channel, and checks that both interfaces
come up. It removes the new section if the reload or interface check fails. The wireless
reload briefly interrupts HaLow. Run the helper again after a wizard reset that removes
the added AP.

#### Manual setup

For a different radio or network layout, inspect the Morse radio, existing wireless interfaces
and client network first. The bench used `radio1` and `ahwlan`. Verify both names on your Pi.

```sh
iw dev
uci show wireless | grep -E '\.(type|device|mode|ssid|network|country|channel)='
ubus call network.interface.ahwlan status
uci changes wireless | wc -l
```

Reuse an existing HaLow AP if one already serves the client network. To add a new AP,
start with zero pending wireless changes and an unused UCI section name. Back up
`/etc/config/wireless` on the Pi before editing. Run these commands over wired SSH,
using your verified radio and network names. Enter a distinct WPA3-SAE passphrase of
8–63 characters when prompted.

```sh
radio=radio1
network=ahwlan
ssid=MANET-PI-XIAO

printf 'HaLow AP passphrase: '
stty -echo
IFS= read -r leaf_key
stty echo
printf '\n'

if [ "${#leaf_key}" -ge 8 ] && [ "${#leaf_key}" -le 63 ] &&
   [ "$(uci changes wireless | wc -l)" -eq 0 ] &&
   ! uci -q get wireless.xiao_leaf >/dev/null; then
    uci set wireless.xiao_leaf=wifi-iface &&
    uci set wireless.xiao_leaf.device="$radio" &&
    uci set wireless.xiao_leaf.network="$network" &&
    uci set wireless.xiao_leaf.mode=ap &&
    uci set wireless.xiao_leaf.ssid="$ssid" &&
    uci set wireless.xiao_leaf.encryption=sae &&
    uci set wireless.xiao_leaf.key="$leaf_key" &&
    uci commit wireless &&
    wifi reload "$radio"
else
    printf 'Check the passphrase length, pending changes, and section name.\n' >&2
fi
unset leaf_key
```

The reload briefly interrupts HaLow. Check `iw dev` for both an AP and a mesh point on the
Morse PHY, and `batctl if` for the mesh interface. If needed, remove only the added
`wireless.xiao_leaf` section, commit wireless, and reload the same radio. Rerunning the
OpenMANET setup wizard removes manually added HaLow AP interfaces. Reapply the AP after any
wizard run that resets wireless.

### 2. Configure the XIAO

On USB serial, use the commands below with the Pi's **HaLow AP** SSID and SAE passphrase.
Use the web setup page on the XIAO's local Wi-Fi if you prefer entering the passphrase there.
Turn off any former static relay uplink address so the Pi can assign a lease.

```text
gwcfg-set-role client
gwcfg-scan
gwcfg-set-uplink "<HaLow AP SSID>" "<HaLow AP passphrase>" sae
gwcfg-set-uplink-static-ip -
gwcfg-save
```

Reboot, then run `gwcfg-status`. Expect `uplink state: up` and a Pi-assigned address.
If the scan shows no AP, check the Pi's interface mode and US country setting. If the XIAO
associates and stays at `no lease`, check that the AP is on the Pi's DHCP-enabled client network.

### 3. Verify from a client

Join the XIAO's 2.4 GHz SoftAP with a phone or laptop. Check that it receives a local lease,
then reach the Pi's LAN address and, if the MeshGate has an uplink, load an Internet page.
On the Pi, `iw dev <HaLow-AP-ifname> station dump` and `cat /tmp/dhcp.leases` corroborate
the XIAO's association and lease. [MeshGate bench result](#meshgate-with-a-leaf-facing-ap)

### Browser push-to-talk

Join the XIAO's Wi-Fi and open the Pi's **Comms** page over HTTPS. On the bench Pi the
HTTPS frontend is at `https://10.41.0.1:8081/comms`. Use a certificate the browser trusts
for that address and allow microphone access. Enable Comms on the Pi and choose the
`web` control source for browser audio.

The browser exchanges audio and PTT events with the Pi over a WebSocket. The Pi handles
Opus/RTP multicast for the selected talk group on the OpenMANET side. The XIAO carries the
browser connection as normal unicast IP. Direct multicast voice clients behind a XIAO
would need separate forwarding support. The current XIAO relay forwards its configured
CoT group and port, which default to `239.2.3.1:6969`. Live two-way audio from a client
behind the XIAO remains to be tested.
[OpenMANET Comms implementation](https://github.com/OpenMANET/openmanetd/tree/dc2e0bd356e037012acd5d11f6283b026ddfde0f/internal/comms)

## First direct-link bench test

The bench base station is a CM4 on a Waveshare CM4-DUAL-ETH-WIFI6-BASE with a Seeed Wio-WM6108
on the WM1302 Pi HAT. Select the `rpi4-mm6108-spi` image. Use the carrier's native gigabit
`ETHERNET 0` port for management. A fresh 1.8.1 Pi image uses `10.41.254.1` on that LAN.
The microSD boot procedure applies to CM4 Lite. The existing
M.2 Wi-Fi card stays installed and its model and driver should be identified from the running
system with `lspci -nnk` (if installed) and `iw dev`. [Waveshare carrier documentation](https://www.waveshare.com/wiki/CM4-DUAL-ETH-WIFI6-BASE)

1. Boot the existing Pi card and inventory the board, firmware, and radios over Ethernet or serial.
   Use `ubus call system board`, `iw dev`, `iw list`, `ubus call network.wireless status`, and
   `batctl if`. Record the HaLow PHY and its interface combinations. Wireless UCI can contain
   credentials, so redact keys before sharing any output. Use a spare card if testing the 1.8.1 image.
2. On a fresh 1.8.1 image, check the default Morse interface before making changes. On the
   CM4 it starts as an SAE infrastructure AP on the US channel plan, bridged into the same
   DHCP-enabled LAN as the wired port. Keep wired management available and leave the
   OpenMANET wizard untouched. For an already-configured image, use OpenWrt wireless
   configuration to set up the same AP and client network.
3. Use one XIAO in `client` role. Run `gwcfg-scan`, match the Pi SSID and security with
   `gwcfg-set-uplink`, and use `gwcfg-set-uplink-static-ip -` if the node previously used a static
   relay lease. Save and reboot, then confirm association and a DHCP lease with `gwcfg-status` and
   corroborate on the Pi.
4. From a client on the XIAO SoftAP, verify unicast to a Pi-side host and DNS if advertised by
   DHCP. Verify CoT in both directions with separate senders and receivers using the same group
   and port (`239.2.3.1:6969` by default). Power-cycle both units, check that the link recovers,
   and repeat with a second XIAO before qualifying the base-station profile.

## CM4 bench result

The CM4 booted the published OpenMANET 1.8.1 image (`bcm2711,mm6108-spi`) from microSD.
The direct STA link required no Pi firmware changes or persistent Pi configuration edits. Wired SSH answered at
`10.41.254.1` on the native Ethernet port. PCI enumeration identified the M.2 card as an Intel
AX210 (`8086:2725`, subsystem `8086:0024`) with `iwlwifi` loaded. The Morse AP came up as
`wlh0` on the default US channel and the XIAO in client mode joined it directly with SAE and
received `10.41.0.158` from the Pi's DHCP server.

The XIAO's boot log exposed a retry that started NAT and CoT before association and DHCP.
With the readiness guard in `main/app_main.c`, the XIAO starts forwarding after DHCP and
advertises the Pi DNS server to its SoftAP clients. A laptop joined to that SoftAP received
a lease, reached a Pi LAN address with ICMP and HTTP, and received a local DNS answer across
the link. Captures confirmed multicast test payloads on UDP 6969 at the Pi HaLow interface
and at the laptop Wi-Fi interface in the reverse direction. The laptop UDP listener did not
receive the reverse packet. Restarting only the Pi's Morse radio triggered a XIAO disconnect
and automatic reassociation with the same lease. Client ping and HTTP worked again after
the restart. Live ATAK delivery remains open.

### MeshGate with a leaf-facing AP

With the OpenMANET 1.8.1 MeshGate profile applied, the WM6108 starts as an 802.11s mesh
point and the XIAO sees no infrastructure AP. On the same stock binary, a separate SAE
AP interface on the Morse radio, attached to `ahwlan`, came up alongside the mesh interface.
Both used the existing US channel 32 (4 MHz, 918 MHz center). The mesh interface remained
active in batman-adv throughout the leaf traffic test.

The XIAO joined the added AP, received `10.41.0.102` by DHCP, and forwarded a laptop's
ICMP, DNS and Internet HTTPS traffic through the MeshGate's Ethernet uplink. The added
AP section was saved in OpenWrt wireless configuration during the test. The Pi still runs
the stock binary and retains its named mesh point. A reboot with both interfaces has not
been tested. The wizard removes manually added HaLow AP interfaces when it resets wireless.
There was no second mesh peer on the bench, so cross-mesh forwarding and concurrency
under mesh peer traffic remain open.

The CM4's Intel AX210 also serves a separate 2.4 GHz client AP. On this bench, the
6 GHz mixed-security configuration failed because hostapd required management frame
protection. The AX210 broadcast on channel 1 with a 20 MHz width, and a laptop joined
with SAE, received a lease on `ahwlan`, and reached the Pi. The XIAO stayed online on
the separate Morse HaLow AP.

## Still to verify

0. **Direct HaLow AP qualification** across multiple XIAOs, including a full cold boot and
   live ATAK clients. See [CM4 bench result](#cm4-bench-result).

1. **Security mode** the Pi's HaLow AP runs — must be one of `open` / `owe` / `sae` (see above).
   `gwcfg-set-uplink` on the XIAO takes exactly those three and has to match.
2. **DHCP scope / lease behaviour**: does the Pi the XIAO associates to run the DHCP server itself,
   or does `openmanetd` centralize it elsewhere? Matters once multiple Pi nodes are in play.
   Also worth noting **whether the Pi's DHCP offers a DNS server** — the XIAO copies the uplink's
   DNS into its own clients' leases, so if the Pi offers none, phones behind the XIAO get IP
   connectivity with no name resolution. The firmware logs a specific warning for this case.
3. **Regulatory / country code** (`morse-regdb`) the Pi's HaLow radio uses. **This one has to be
   fixed on the Pi, not the XIAO: the XIAO is US / 902–928 MHz and cannot be built otherwise.** Its
   module is a Quectel FGH100M-H, a 902–928 MHz part whose BCF carries US calibration only — see
   [`HARDWARE.md`](HARDWARE.md) "Regulatory domain". So the Pi's HaLow radio must run **US**.
   **Largely derisked 2026-08-16** (see the module-match point above): this specific Pi's HaLow
   module is confirmed to also be a Quectel FGH100M-H, the same US-only `-H` part as the XIAO's —
   so it isn't just supposed to match, it's hardware-incapable of a working non-US configuration.
   Still worth a `gwcfg-scan`/`morse-regdb` sanity check once the AP-mode question (item 0) is
   settled, but no longer a likely independent cause of a failed scan on this pairing.

   **Unlike 1/2/4 this is not NVS-provisioned on the XIAO side** — confirmed by reading
   `mmhalow_init()` in the real SDK: there is no per-connection channel argument in the STA connect
   API at all. The country code is a *build-time* Kconfig value (`CONFIG_HALOW_COUNTRY_CODE`) that
   determines the STA's legal channel list before it ever scans, and `gwcfg-*` cannot change it at
   runtime.

   A mismatch is silent and looks like the AP being down. `gwcfg-scan` prints the region it
   scanned for exactly this reason.
4. **Once a second Pi joins the mesh**: does a Pi's HaLow radio need to run mesh-point (backbone)
   *and* AP (for XIAO nodes) concurrently on one radio (mac80211 multi-vif), or does each XIAO
   always pair to one specific Pi? Check vif-combination support (`iw list`) at that point. Doesn't
   block a single-Pi build. **Narrower and more urgent than it looks**: `openmanetd`'s own
   `wifi_config.proto` (see above) models one radio as one `WifiMode`, so even a *single*-Pi build
   needs that Pi's HaLow radio actually set to `AP` mode with `SAE`/`OWE`/`NONE` encryption - not
   `Mesh` mode, and not a `PSK`/`PSK2` encryption choice the UI will happily let you pick. Check with
   `openmanetd`'s `GetRadioSettings`/dashboard, or `iw dev` / `hostapd_cli -i <ifname> status` on the
   Pi directly, before assuming a scan failure is regulatory or hardware.

## What the XIAO does *not* get from the Pi

Worth stating, because it shapes what is and isn't possible:

- **No inbound unicast to a specific client behind the XIAO.** batman-adv is a Layer 2 mesh with no
  concept of routing to an IP subnet that only exists behind a NAT'd leaf. Nothing on the mesh can
  originate a connection *to* a phone on the XIAO's SoftAP. The v2 fix, if it's ever needed, is a
  static route on the gateway Pi — not a firmware change. See [`ROADMAP.md`](ROADMAP.md) for the
  full NAT-vs-routed reasoning.
- **Multicast is the exception**, and it is why the CoT relay exists: because the backbone is one
  flat L2 domain, CoT multicast crosses the mesh without extra plumbing, and the XIAO's relay
  bridges it across the two dissimilar radios that lwIP won't bridge on its own.
