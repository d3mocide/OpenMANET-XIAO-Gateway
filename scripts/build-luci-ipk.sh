#!/bin/sh
set -eu

if [ "$#" -ne 2 ] || [ ! -x "$1" ] || [ ! -d "$2" ]; then
	echo "Usage: $0 /path/to/OpenMANET/scripts/ipkg-build existing-output-directory" >&2
	exit 2
fi

ipkg_build=$(realpath "$1")
output=$(realpath "$2")
repo=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
package="$repo/packages/luci-app-xiao-gateway"
version=$(sed -n 's/^PKG_VERSION:=//p' "$package/Makefile")
depends=$(sed -n 's/^LUCI_DEPENDS:=+//p' "$package/Makefile" | sed 's/ +/, /g')

staging=$(mktemp -d)
trap 'rm -r -- "$staging"' EXIT
mkdir -p "$staging/CONTROL" "$staging/www"
cp -pR "$package/root/." "$staging/"
cp -pR "$package/htdocs/." "$staging/www/"

# Build the same static rpcd helper as the OpenMANET SDK package recipe.
mkdir -p "$staging/usr/libexec/rpcd"
(
	cd "$package/src"
	CGO_ENABLED=0 GOTOOLCHAIN=local GOOS=linux GOARCH=arm64 "${XIAO_GO:-go}" build \
		-buildvcs=false -trimpath -o "$staging/usr/libexec/rpcd/xiao-gateway" .
)

cat > "$staging/CONTROL/control" <<EOF
Package: luci-app-xiao-gateway
Version: $version
Architecture: aarch64_cortex-a72
Depends: $depends
License: GPL-3.0-only
Section: luci
Priority: optional
Installed-Size: 0
Description: LuCI setup and enrollment for XIAO HaLow gateways
EOF

cat > "$staging/CONTROL/postinst" <<'EOF'
#!/bin/sh
[ -n "${IPKG_INSTROOT:-}" ] && exit 0
/usr/libexec/xiao-gateway-home install || exit $?
rm -f /tmp/luci-indexcache.*
killall -HUP rpcd 2>/dev/null || :
EOF
cat > "$staging/CONTROL/prerm" <<'EOF'
#!/bin/sh
"${IPKG_INSTROOT:-}/usr/libexec/xiao-gateway-home" remove
EOF
chmod 755 "$staging/CONTROL/postinst" "$staging/CONTROL/prerm"

# ipkg-build records the input ownership and timestamps in the archives.
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-$(git -C "$repo" log -1 --format=%ct)}
fakeroot sh -c 'chown -R 0:0 "$2" && exec "$1" "$2" "$3"' \
	sh "$ipkg_build" "$staging" "$output"
