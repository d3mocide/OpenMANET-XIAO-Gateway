# XIAO Gateways for OpenMANET

Install the optional LuCI package on the Pi to see and manage XIAO leaves.
The alpha package was tested on stock OpenMANET 1.8.1 on a CM4 with the WM6108 SPI radio.

## Install

1. Download the `aarch64_cortex-a72` package from the
   [alpha release](https://github.com/d3mocide/OpenMANET-XIAO-Gateway/releases/tag/v0.1.0-alpha).
2. In the Pi’s LuCI, open **System → Software → Upload Package** and install the `.ipk`.
3. Open **Services → XIAO Gateways** over HTTPS.

**Home** shows enrolled and connected XIAOs. Expand **Mode** for live HaLow connections.
**Status → Overview** shows stations on the leaf AP, including their lease and signal
when available. A lease can outlast a station’s association.

Installation preserves the Pi’s wireless settings. If an active Morse MeshGate has
only a mesh interface, use **Add and apply** over the Pi’s wired client LAN to add a
same-channel SAE AP on `ahwlan`. LuCI rolls back the change if it cannot confirm
management connectivity. Refresh after the radio starts. The OpenMANET setup wizard
can remove the added AP when it resets wireless.

## Enroll and manage a XIAO

First give the leaf the Pi’s HaLow settings and confirm that it has a DHCP lease.
[Pi and XIAO setup](../../design/PI_SIDE.md#set-up-a-xiao-leaf-with-openmanet)

### Pair using the OLED

1. Find the unclaimed leaf by its lease in **Services → XIAO Gateways**.
2. Press and release BOOT on the XIAO for about half a second. The display shows the code
   for five minutes.
3. Open **Pair from the OLED**, enter the eight four-character groups, and set a new
   admin password. Select **Pair XIAO** and wait for confirmation.

The Pi verifies the device’s TLS certificate using the displayed code, sets the XIAO
password, and enrolls the leaf. Briefly press BOOT again to get a new code if it expires.

### Enroll an already claimed node

1. Claim the XIAO on its own Wi-Fi using the USB setup code. In its web UI, enable
   **Allow management from this node’s uplink**, then save and reboot.
2. Run `gwcfg-show-cert` on the XIAO’s USB console to get its certificate fingerprint.
3. In LuCI, open **Enroll an already claimed XIAO** for the correct station. Enter the
   fingerprint and the XIAO admin password.

For a rename, enter the new name and the node password, then select **Save node name**.
LuCI reads the saved name back from the node. The Pi records the MAC, TLS fingerprint,
name, and last successful verification. Enter the password per operation.

## Build from an OpenMANET tree

Use a configured OpenMANET 24.10 build tree with the LuCI and OpenMANET feeds. Copy
this directory into `package/`, select `luci-app-xiao-gateway` as a module, then build it.

```sh
make package/luci-app-xiao-gateway/compile V=s
```

To build the alpha’s Pi package with Go and the OpenMANET packaging tool, use
[`scripts/build-luci-ipk.sh`](../../scripts/build-luci-ipk.sh). For local tests, from the
gateway repository run:

```sh
node --test packages/luci-app-xiao-gateway/tests/leaf.test.cjs
(cd packages/luci-app-xiao-gateway/src && go test ./...)
```

## CM4 bench validation

The OLED flow paired a display-equipped leaf, and the alpha’s headless setup enrolled a
freshly flashed spare over HaLow. LuCI verified an authenticated rename. The spare kept
its settings and admin password after reboot. The package upgrade preserved the Pi’s
wireless settings. [Alpha release results](../../RELEASE_NOTES.md)
