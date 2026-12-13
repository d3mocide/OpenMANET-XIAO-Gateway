# OpenMANET XIAO Gateway v0.1.0-alpha

This alpha supports the Seeed XIAO ESP32-S3 with the XIAO WM6108 HaLow expansion board. The
bench configuration used stock OpenMANET 1.8.1 on a Raspberry Pi CM4 with the WM1302 carrier
and Wio-WM6108 radio. The HaLow build is for US 902–928 MHz hardware.

## Install

- Use the [Web Flasher](https://d3frag.net/OpenMANET-XIAO-Gateway/) in desktop Chrome or Edge.
  Select `v0.1.0-alpha`, flash the XIAO, and provision the Pi’s HaLow AP credentials.
- On a compatible Pi, install the optional `luci-app-xiao-gateway` package for
  `aarch64_cortex-a72` under **System → Software** in LuCI. The package adds a Home card,
  live HaLow clients in the Mode chart, and **Services → XIAO Gateways**.
- Once a leaf has joined HaLow, use the OLED and BOOT button to pair it in LuCI, or enroll an
  already claimed leaf. See the [Pi and XIAO setup guide](design/PI_SIDE.md#set-up-a-xiao-leaf-with-openmanet)
  and the [LuCI installation and pairing instructions](packages/luci-app-xiao-gateway/README.md).

## Bench qualification

The pre-release XIAO leaf build completed eight hours of forwarded 128 kbps audio with zero
underruns, 23,076 out of 23,077 successful forwarded pings, zero HTTPS probe failures, and
continuous USB telemetry and firmware uptime. The minimum internal SRAM since boot was 66 KiB,
and the smallest sampled largest block was 36 KiB. This test covered one stationary leaf.

The released image passed a clean flash on a second XIAO. It joined the Pi, enrolled in
LuCI through the headless setup flow, and retained its settings and admin password after
reboot. The separate OLED pairing test used a display-equipped leaf.

Range, portable battery life, multiple leaves under concurrent load, and sustained higher
throughput are follow-up tests. XIAOs associate with the Pi as HaLow stations. The standalone
relay role is available separately in the same image and currently uses static addressing on
its HaLow downlink. See [node roles](README.md#node-roles-client-and-relay).

## Recovery

Keep the USB connection available for initial setup and recovery. A factory reset from the
running firmware clears node settings and admin credentials. See the
[hardware guide](design/HARDWARE.md) for the BOOT button and recovery procedure. Confirm which
version and erase option are selected in the Web Flasher before upgrading a configured node.
