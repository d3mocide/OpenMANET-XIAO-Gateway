# Roadmap

## Status at a glance

[`v0.1.0-alpha`](https://github.com/d3mocide/OpenMANET-XIAO-Gateway/releases/tag/v0.1.0-alpha)
is the baseline for the portable XIAO leaf. The [Web Flasher](https://d3frag.net/OpenMANET-XIAO-Gateway/)
offers the released firmware and the setup tutorial. Use the [engineering log](ENGINEERING_LOG.md)
for dated experiments and design decisions.

| Scope | Evidence |
| --- | --- |
| Stock OpenMANET 1.8.1 on the CM4 with WM1302 and Wio-WM6108 | Two XIAOs associated as HaLow stations. The Pi provided their DHCP leases. |
| Stationary leaf endurance | Eight hours of forwarded 128 kbps audio with zero underruns, 23,076 of 23,077 pings delivered, and zero HTTPS probe failures. |
| Clean alpha flash | The spare joined the Pi after a fresh flash, enrolled in LuCI, and retained its settings and admin password after reboot. |
| OLED setup | A display-equipped leaf paired in LuCI using the code shown on the node. The clean alpha smoke test used the headless setup path. |
| Standalone relay | A two-XIAO bench test used ordinary Wi-Fi upstream and static addresses on the HaLow downlink. |

[Release notes](../RELEASE_NOTES.md) · [Pi setup and bench results](PI_SIDE.md#set-up-a-xiao-leaf-with-openmanet)

## Build-order checklist

1. **Portable node** — fit the XIAO and WM6108, keep the OLED readable, and leave BOOT,
   USB recovery, and antenna connections accessible. Verify the radio’s 5 V supply under
   transmit load before measuring battery runtime. [Power and hardware](HARDWARE.md#power)
2. **Field qualification** — measure battery runtime, range, and forwarding with multiple
   leaves under load. Verify reconnection and sustained throughput at the rates we intend
   to publish.
3. **Management** — test first use and configuration changes on iPhone Safari and keep
   recovery instructions aligned with the release.
4. **Networking** — verify delivery with a second OpenMANET mesh peer and live ATAK/CoT
   clients. Establish the desired client subnet and discovery model before changing NAT.

The [bring-up checklist and results](ENGINEERING_LOG.md#build-order-checklist) record bench
steps. The [original review](PROJECT_REVIEW_2026-09-10.md) captures the initial findings.

## OpenMANET companion package

The optional LuCI package runs on stock OpenMANET. It adds the XIAO card, live HaLow
stations in Mode, and an enrollment page. A leaf needs its HaLow credentials and a Pi lease
before OLED pairing. Keep the integration in the [LuCI package](../packages/luci-app-xiao-gateway/README.md)
while qualifying additional OpenMANET targets.

### 4. Captive portal and mDNS

Phone first-use access, trusted local HTTPS, and node discovery need more field validation.
Use the node’s lease address for the alpha. See the
[phone management notes](ENGINEERING_LOG.md#4-captive-portal-and-mdns).

## All-HaLow relay

The Pi-to-leaf path uses a HaLow AP and a XIAO station. An intermediate all-HaLow relay
would need simultaneous AP and station operation on its single HaLow radio. Keep this as a
separate investigation from the existing Wi-Fi-uplink relay.
[Relay investigation](ENGINEERING_LOG.md#all-halow-relay)

## Settled decisions

- The alpha runs the XIAO’s Wi-Fi clients on a local DHCP/NAT subnet. The Pi assigns the
  leaf itself a HaLow address.
- Keep stock OpenMANET as the Pi baseline. The LuCI extension is optional.
- Use physical setup codes for first ownership, HTTPS for management, and certificate
  pinning when the Pi enrolls a node.
- Keep the US-only firmware tied to the XIAO radio and calibration data.

[Detailed decisions](ENGINEERING_LOG.md#settled-decisions) ·
[Known limits and open questions](ENGINEERING_LOG.md#known-limitations--decisions-not-bugs)
