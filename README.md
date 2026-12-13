# OpenMANET XIAO Gateway

A Seeed XIAO ESP32-S3 with a WM6108 HaLow board connects Wi-Fi clients to an OpenMANET Pi.
The alpha firmware targets US 902–928 MHz hardware.

[Web Flasher and setup tutorial](https://d3frag.net/OpenMANET-XIAO-Gateway/) ·
[Download v0.1.0-alpha](https://github.com/d3mocide/OpenMANET-XIAO-Gateway/releases/tag/v0.1.0-alpha) ·
[Release notes](RELEASE_NOTES.md)

```text
Phone or laptop  ── 2.4 GHz Wi-Fi ──  XIAO leaf  ── HaLow ──  OpenMANET Pi
                                      local DHCP + NAT         AP + Pi client LAN
```

The Pi assigns the leaf a HaLow lease. The XIAO assigns addresses to clients on its own
Wi-Fi subnet and forwards their traffic through NAT. The firmware also relays the
configured Cursor-on-Target (CoT) multicast group. The XIAO joins the Pi as a HaLow station.

## Flashing (no toolchain needed)

1. Fit both antennas and plug the XIAO into a desktop computer with a USB data cable.
2. Open the Web Flasher in Chrome or Edge, choose the tagged alpha, and select
   **Connect & flash**. Leave the erase option off to preserve a configured node.
3. Prepare the Pi’s HaLow AP and follow the setup path for your leaf. The tested base was
   a CM4 on stock OpenMANET 1.8.1 with the WM1302 carrier and Wio-WM6108 SPI radio.
   [Pi setup guide](design/PI_SIDE.md#set-up-a-xiao-leaf-with-openmanet)

## Configuring a node

| Setup | First claim |
| --- | --- |
| **With an OLED** | Save the HaLow AP credentials over USB and reboot. Once the Pi gives the leaf a lease, briefly press BOOT to start pairing and enter the displayed code in LuCI. |
| **Without an OLED** | Read the USB setup code in the flasher. Join `xiao-gateway-xxxx` with Wi-Fi password `openmanet`, open `https://172.16.50.1/`, and create an admin password. Then set the Pi’s HaLow credentials on the XIAO. |

The XIAO uses a self-signed certificate. Check it against `gwcfg-show-cert` over USB.
Read the setup code with `gwcfg-show-setup-secret` at 115200 baud if you use a serial
terminal. Enter the Pi’s **HaLow AP** credentials in client mode and select its security mode.
The alpha supports open, OWE, and SAE. Save and reboot to apply wireless changes.

### Manage an enrolled node over OpenMANET

Install the optional `luci-app-xiao-gateway` package and open **Services → XIAO Gateways**
over HTTPS. LuCI shows the leaf’s lease and can pair it from the OLED or enroll a previously
claimed leaf using its TLS fingerprint. [LuCI installation and enrollment](packages/luci-app-xiao-gateway/README.md)

For direct node management, enable **Allow management from this node’s uplink** on a claimed
XIAO. Connect to the Pi’s **client LAN**, open the leaf’s HaLow address over HTTPS, and use
the XIAO admin password. [Wired management and dual Ethernet](design/PI_SIDE.md#manage-from-the-pis-client-lan)

### Node roles: client and relay

- **Client (default)** serves a local 2.4 GHz Wi-Fi AP and joins a HaLow AP on a Pi or a relay.
- **Relay** joins an ordinary Wi-Fi AP upstream and serves HaLow downstream. Leaves behind
  it use static HaLow addresses. Configure both radios before switching roles.
  [Relay setup](design/HARDWARE.md#configure-a-relay-and-leaf)

An all-HaLow chain would require simultaneous station and AP operation on the intermediate
XIAO. This firmware supports one HaLow network interface per XIAO.
[All-HaLow relay investigation](design/ROADMAP.md#all-halow-relay)

## Diagnosing a node

- **No USB port or repeated resets** — check the data cable, direct USB power, and the HAT’s
  5 V and ground connections.
- **Slow blink** — check the Pi’s AP, SSID, security, and country profile.
- **Double blink** — check DHCP on the Pi’s HaLow client network.
- **Locked out** — hold BOOT for five seconds while the node runs to clear its settings.

Use `gwcfg-status`, `gwcfg-radio`, and `gwcfg-scan` at 115200 baud for more detail.
[Hardware and bring-up runbook](design/HARDWARE.md#part-2--bring-up-runbook)

## Building

Use [ESP-IDF 5.5.6](https://docs.espressif.com/projects/esp-idf/en/v5.5.6/esp32s3/get-started/)
for the same toolchain as the release.

```sh
idf.py set-target esp32s3
idf.py build
idf.py -p <PORT> flash monitor
```

CMake fetches the pinned Morse Micro HaLow component. The PlatformIO project is for code
navigation. Use ESP-IDF to build and flash binaries.

## Documentation

| Guide | Use it for |
| --- | --- |
| [Hardware](design/HARDWARE.md) | Parts, pinout, OLED, power, and troubleshooting. |
| [Pi setup](design/PI_SIDE.md#set-up-a-xiao-leaf-with-openmanet) | Stock OpenMANET, MeshGate access points, and DHCP. |
| [LuCI package](packages/luci-app-xiao-gateway/README.md) | Install, pair, enroll, and build the extension. |
| [Roadmap](design/ROADMAP.md) | Alpha qualification, portable-node work, and known limits. |
| [Engineering log](design/ENGINEERING_LOG.md) | Dated bring-up evidence and implementation decisions. |
