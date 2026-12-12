XIAO_GO ?= go

.PHONY: clean compile install

clean:
	$(RM) xiao-gateway

compile:
	CGO_ENABLED=0 GOTOOLCHAIN=local GOOS=linux $(XIAO_GO) build -trimpath -o xiao-gateway .

install: xiao-gateway
	install -d "$(DESTDIR)/usr/libexec/rpcd"
	install -m 0755 xiao-gateway "$(DESTDIR)/usr/libexec/rpcd/xiao-gateway"
