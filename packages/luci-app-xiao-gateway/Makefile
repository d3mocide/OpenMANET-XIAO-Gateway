include $(TOPDIR)/rules.mk

LUCI_TITLE:=XIAO HaLow Gateway
PKG_VERSION:=0.1.0-alpha
LUCI_DEPENDS:=+luci-base +luci-mod-status +rpcd-mod-iwinfo +rpcd-mod-luci
LUCI_BUILD_DEPENDS:=golang/host
PKG_LICENSE:=GPL-3.0-only

include $(TOPDIR)/feeds/openmanet/lang/golang/golang-values.mk
MAKE_VARS += XIAO_GO="$(STAGING_DIR_HOSTPKG)/lib/go-$(GO_HOST_VERSION)/bin/go" \
	GOARCH="$(GO_ARCH)" GOARM="$(GO_ARM)" GOMIPS="$(GO_MIPS)"

define Package/luci-app-xiao-gateway/prerm
	"$${IPKG_INSTROOT}/usr/libexec/xiao-gateway-home" remove
endef

include $(TOPDIR)/feeds/luci/luci.mk
