# Working notes for agents

ESP-IDF firmware for a Seeed XIAO ESP32-S3 + Seeed XIAO WM6108 (HaLow) node: phones associate to
the XIAO's 2.4 GHz SoftAP, and it relays their traffic — including ATAK CoT multicast — over a
HaLow uplink into an OpenMANET mesh via a Raspberry Pi.

The HaLow module is a **Quectel FGH100M-H** (Morse Micro MM6108 silicon): **902–928 MHz, US only,
one build**. Don't add regions — see the `CONFIG_HALOW_COUNTRY_CODE` entry below.

Read [the roadmap](design/ROADMAP.md) for current status and the
[engineering log](design/ENGINEERING_LOG.md) for measured results and implementation details.

## The rule that matters most

**Verify API semantics against upstream source, not memory.**

A compiling ESP-IDF build proves internal consistency. It does not prove an API means what the call
site assumes. Three separate review passes have each found bugs in clean-compiling, clean-warning
firmware that would have failed silently on hardware and looked like radio problems:

| Bug | What "obviously" seemed true | What the source said |
|---|---|---|
| CoT relay dropped 100% of datagrams | `IP_PKTINFO.ipi_addr` identifies the arrival interface | lwIP fills it from the packet's *destination* — always the multicast group. `ipi_ifindex` is the arrival signal. |
| SoftAP clients had no working DNS | The DHCP server offers a sensible default | `dhcpserver.c` initializes `dhcps_dns = 0x00` and only emits the option when explicitly enabled. |
| NAPT on the wrong netif | NAT belongs on the upstream interface | `esp_netif` sets the flag on exactly the netif you hand it and clears every other; it belongs on the AP side. |

The same discipline has also *saved* work — a note claiming `mmhalow_disconnect()` didn't exist was
wrong; fetching the component and reading `mmhalow.h` settled it in minutes. And `esp_http_server`
has no `HTTPD_503`/`HTTPD_409` members, which would have been compile errors. Same again for a
"free" per-netif byte-counter idea (2026-08-30): lwIP's own SNMP MIB2 counters
(`netif->mib2_counters`, `lwip/snmp.h`) looked like the answer, but `MIB2_STATS` defaults to `0`
with no ESP-IDF Kconfig knob to enable it, and `esp_netif.h` exposes no accessor for the underlying
`struct netif *` to flip it from application code anyway (only
`esp_netif_get_netif_impl_index()`/`_name()`) — reading `esp_netif.h` and `lwip/opt.h` first avoided
a design built on reaching into private lwIP internals. `main/cot_relay.h`'s
`cot_relay_counters_t` comment has the full citation.

So: when touching an unfamiliar API, fetch and read it.

```sh
# ESP-IDF at the pinned version
curl -s https://raw.githubusercontent.com/espressif/esp-idf/v5.5.1/<path>

# The HaLow component (headers, examples, board configs)
curl -s https://components.espressif.com/api/components/morsemicro/halow   # -> .versions[0].url
```

Cite the file and line in the code comment or commit message so the next person can re-check rather
than trust.

## Building and verifying

Use **ESP-IDF v5.5.6** to match the alpha release build.

```sh
idf.py set-target esp32s3
idf.py build
```

- **Always run a real build before claiming a change works.** It's the only way to catch a
  compile/config error before it costs hardware-debugging time.
- **Never pipe `idf.py build` through `tail`/`head`** to shorten output — the shell exit code then
  reflects the pipe, not the build, and it will claim success on real failures. Grep the log for
  `error:`/`FAILED` instead of trusting `$?`.
- CI builds every push to `main` and every PR (one US build — see the region note below), in the
  official `espressif/idf` Docker image.

The alpha application is 1,949,216 bytes, leaving about 38% of its 3 MiB app slot available.

## Things that look like cleanup but aren't

See [the engineering decisions](design/ENGINEERING_LOG.md#settled-decisions) before changing
these assumptions.

- **The auth design needs a bundled ~2 KB SHA-256/HMAC in `web_ui.html`.** `crypto.subtle` is only
  available in secure contexts and `http://172.16.50.1` is not one — switching to WebCrypto gives
  you `undefined` on the device, silently.
- **No hardcoded default admin password**, ever. Forced change on first use. This is a compliance
  constraint (CA SB-327, UK PSTI), not a preference.
- **Authentication lands before any firmware-upload endpoint**, and
  `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE` stays off until the app calls
  `esp_ota_mark_app_valid_cancel_rollback()`.
- **NAPT goes on the SoftAP netif, the uplink is the default route, and the uplink's DNS is copied
  into the SoftAP's DHCP offers.** All three, or clients get an address and no connectivity.
- **`reject_if_remote()` stays** when auth arrives. Subnet authorization and authentication defend
  against different attackers.
- **Integer arithmetic for frequency formatting**, not `%f`. `CONFIG_LIBC_NEWLIB_NANO_FORMAT` is off
  today but is exactly the knob someone reaches for to shrink a binary, and the failure mode is
  garbage in the scan table during bring-up.
- **`CONFIG_HALOW_COUNTRY_CODE` is fixed at `"US"` and cannot be made runtime-configurable.** The SDK
  reads it from Kconfig before the radio scans. US isn't a default to be generalized later: the
  FGH100M-H is a 902–928 MHz part and its BCF (`bcf_fgh100mhaamd.bin`) carries real calibration for
  US only. The old nine-region matrix and `country-configs/` were deleted for that reason — see
  `design/HARDWARE.md` "Regulatory domain".

## Conventions

- **Comments explain *why*, and cite sources for non-obvious API behaviour.** The existing code does
  this heavily — match it. A comment that restates the code is noise; one that says which upstream
  file proves the call is correct is what stops the next person reverting a subtle fix.
- **Comments in the C sources cost zero flash — don't thin them to save space.** Measured, not
  assumed: stripping all 54,880 bytes of comments from `main/*.c`/`*.h` and rebuilding produced a
  binary of *identical* size, differing only in the ELF hash, the image checksum, and a few
  embedded `__LINE__` values. The preprocessor discards comments before codegen.
  **`main/web_ui.html` is the one exception**, because it's embedded verbatim — and
  `main/minify_web_ui.py` already strips *and gzips* the embedded copy at build time (52,818 →
  44,362 → 10,668 bytes), so the source file should stay commented too. Don't delete that build
  step, and don't hand-minify the source. Both stages earn their place: gzip alone gives 12,245
  bytes, so minifying first is still worth ~13% on top of it.
- **Bump `GW_CONFIG_VERSION`** (`main/gw_config.h`) whenever `gw_config_t`'s layout *or the meaning
  of a field* changes. Stored config is discarded on mismatch, which is deliberate.
- **New GPIO goes in `main/board.h`** and must not collide with the `CONFIG_MM_*` pins (1, 2, 3, 4,
  5, 7, 8, 9).
- **Never log a passphrase.** `/api/log` serves the log ring over HTTPS, and `GET /api/config` never
  echoes passwords back. Keep both true.
- **Update `design/ROADMAP.md`** when a release milestone or remaining priority changes.
  Add dated bench results to `design/ENGINEERING_LOG.md`.
- **Update `design/PI_SIDE.md`** whenever something about the Pi gets confirmed, and cite how.

## Layout

```
main/           ESP-IDF firmware and host tests
design/         hardware, OpenMANET setup, roadmap, and engineering references
docs/           GitHub Pages flasher and setup guide
packages/       optional LuCI extension
```
