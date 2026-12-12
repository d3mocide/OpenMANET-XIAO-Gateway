# XIAO Gateways for OpenMANET

Optional LuCI app for a stock OpenMANET Pi. Open **Services → XIAO Gateways**
after installing the package. The page shows an existing Morse HaLow AP and
matches associated stations to DHCP leases. On a MeshGate with an active Morse
mesh interface and no HaLow AP, it can add a same-channel SAE AP on `ahwlan`.

Use wired management when applying a wireless change. LuCI checks management
connectivity after the apply. Verify AP association and a DHCP lease separately.
The OpenMANET wizard can remove the leaf AP when it resets wireless settings.

On OpenMANET, the **XIAO Gateways** widget on **Home** shows enrolled and
connected XIAOs and the leaf AP. The package installs a reversible hook into
the OpenMANET Home template. **Status → Overview** also has a card that refreshes with LuCI's
status page. It shows the leaf AP, the number of associated stations, and
each station's DHCP address and signal. **Open XIAO Gateways** links to setup.
The card counts AP stations. **Managed XIAOs** in the Services page lists the
devices you have enrolled.

## Enroll and manage a XIAO

### Pair using the OLED

1. Connect the XIAO to the Pi's HaLow AP and wait for the OLED to show an IP.
2. Open **Services → XIAO Gateways** over HTTPS. Find the device by its IP
   and open **Pair from the OLED**.
3. Press and release the XIAO's BOOT button for about half a second. Enter
   both rows of the displayed code and choose a new XIAO admin password.
4. Select **Pair XIAO**. The Pi verifies the node's certificate against a
   proof of the displayed code, sets the password on the XIAO, and enrolls
   it. The OLED pairing window closes after five minutes or when pairing finishes.
   If it expires, briefly press BOOT again and use the new code.

Pairing starts after the device joins HaLow. Joining the Pi from a clean image
without entering the HaLow network settings is a separate provisioning step.
The regular status screen shows the node name, link, IP and RSSI. Battery
readout requires a separate measurement circuit.

The local USB console's `gwcfg-reopen-onboarding` command also opens the OLED
pairing window on an unclaimed node with a working display.

### Enroll an already claimed node

1. Provision the XIAO as a HaLow leaf and verify it has a Pi DHCP lease.
   Follow the [XIAO setup guide](../../design/PI_SIDE.md#set-up-a-xiao-leaf-with-openmanet).
2. Claim the device and set its admin password. Enable uplink management
   on the XIAO and read its TLS fingerprint using `gwcfg-show-cert` over USB.
3. Open **Services → XIAO Gateways** in LuCI over HTTPS. Under **Enroll a
   XIAO**, verify the station MAC address and enter the certificate
   fingerprint and the XIAO admin password.
4. To rename an enrolled node, enter its new node name and admin password,
   then choose **Save node name**. The Pi reads the saved name back from the
   device.

The Pi uses the current DHCP lease to locate the node and verifies the pinned
certificate before authenticating. Its registry stores the MAC, fingerprint,
node name, and time of the last authenticated operation. The node password is
required per operation and is kept out of the registry. A DHCP lease can outlast
a connection, so the address alone does not indicate that a node is online.

## Build from an OpenMANET tree

Use a configured OpenMANET 24.10 build tree with its LuCI and OpenMANET feeds
installed. The package includes an architecture-specific rpcd helper built with
the OpenMANET Go host toolchain.
Copy this package into the build tree's `package/` directory, select
`luci-app-xiao-gateway` as a module, then build it.

```sh
make package/luci-app-xiao-gateway/compile V=s
```

Install the resulting `.ipk` on the Pi with `opkg install /tmp/<package>.ipk`
or upload it in **LuCI → System → Software**. It adds a LuCI menu, a view,
and access rules for wireless configuration, station status and enrollment.
Installing it leaves the wireless settings in place.

From the XIAO Gateway repo, run the view tests with:

```sh
node --test packages/luci-app-xiao-gateway/tests/leaf.test.cjs
```

See the [roadmap](../../design/ROADMAP.md#openmanet-companion-package) for
phone setup and further remote management.

## CM4 bench validation

Bench package `0.1.0-bench5` was installed on the Pi. The Home widget appeared
and the XIAO Gateways page listed the pairing form for the connected leaf.
The Pi observed a physical-pairing window opened from the leaf's USB console.
The initial claim timed out while the bench link was dropping packets. After
repositioning the leaf, the operator paired it through LuCI using the OLED
code. The Pi recorded `xiao-leaf-2` at `10.41.0.114` as fully enrolled.

Bench package `0.1.0-bench4` was installed on the stock CM4. Its LuCI page
rejected a mismatched certificate fingerprint, enrolled the real XIAO over
HaLow, and saved a node name change. The USB console confirmed the change on the
XIAO, and the original name was restored from LuCI. The upgrade preserved the
wireless file byte-for-byte. Earlier tests of the same enrollment helper from
the development laptop also rejected an incorrect password and verified that
the new name persisted after a XIAO reboot and reconnection.

Bench package `0.1.0-bench3` adds the Status → Overview card. On the same stock CM4,
the card showed the existing leaf AP and the connected station's DHCP address,
and its link opened the XIAO setup page. The upgrade preserved the wireless file
byte-for-byte.

Bench package `0.1.0-bench2` was installed on stock OpenMANET 1.8.1. The installed
view displayed the existing HaLow AP, the associated XIAO, and its DHCP lease.
With the original wireless file backed up, a mesh-only test profile was loaded
and **Add and apply** created an SAE AP on the same channel. The mesh interface
remained active in batman-adv, and the XIAO rejoined and answered pings. LuCI can
reload before the radio is ready. Use **Refresh** after it starts to see the AP
interface and station lease.

This test had one OpenMANET base station and one XIAO. Traffic through a second
mesh peer and builds across the full OpenMANET target matrix remain unverified.
