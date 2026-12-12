package main

import (
	"context"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPairingFingerprintBindsCodeToCertificate(t *testing.T) {
	code := []byte("0123456789abcdef")
	var cert *x509.Certificate
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/api/auth/status" ||
			r.ContentLength != 0 || r.Header.Get("Authorization") != "" {
			t.Error("certificate probe sent an unexpected request")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		fingerprint := sha256.Sum256(cert.Raw)
		mac := hmac.New(sha256.New, code)
		mac.Write([]byte("xiao-pair-v1"))
		mac.Write(fingerprint[:])
		json.NewEncoder(w).Encode(authStatus{Proof: hex.EncodeToString(mac.Sum(nil))})
	}))
	defer server.Close()
	cert = server.Certificate()
	host := strings.TrimPrefix(server.URL, "https://")
	fingerprint, err := pairingFingerprint(context.Background(), host, code)
	if err != nil {
		t.Fatal(err)
	}
	expected := sha256.Sum256(cert.Raw)
	if fingerprint != hex.EncodeToString(expected[:]) {
		t.Fatal("the verified fingerprint differs from the presented certificate")
	}
	if _, err := pairingFingerprint(context.Background(), host, []byte("badbadbadbadbad!")); err == nil {
		t.Fatal("a wrong setup code verified the certificate")
	}
}

func TestClaimUsesPinnedTLSAndKeepsTheNodeSession(t *testing.T) {
	const password = "bench-test-password"
	const code = "0123456789abcdef0123456789abcdef"
	const saltHex = "00112233445566778899aabbccddeeff"
	const iterations = 100
	salt, _ := hex.DecodeString(saltHex)
	expectedKey, err := pbkdf2.Key(sha256.New, password, salt, iterations, 32)
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET /api/auth/new-salt":
			json.NewEncoder(w).Encode(map[string]any{"salt": saltHex, "iterations": iterations})
		case "POST /api/auth/password":
			var body map[string]string
			if json.NewDecoder(r.Body).Decode(&body) != nil || body["setup_secret"] != code ||
				body["stored_key"] != hex.EncodeToString(expectedKey) || len(body) != 2 {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			http.SetCookie(w, &http.Cookie{Name: "gwsess", Value: "claim-session", Path: "/", Secure: true})
		case "GET /api/config":
			cookie, err := r.Cookie("gwsess")
			if err != nil || cookie.Value != "claim-session" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			json.NewEncoder(w).Encode(map[string]string{"node_id": "bench-leaf"})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	pin := sha256.Sum256(server.Certificate().Raw)
	gateway, err := newGateway(strings.TrimPrefix(server.URL, "https://"), hex.EncodeToString(pin[:]))
	if err != nil {
		t.Fatal(err)
	}
	defer gateway.client.CloseIdleConnections()
	ctx := context.Background()
	if err := gateway.claim(ctx, password, code); err != nil {
		t.Fatal(err)
	}
	var config map[string]string
	if err := gateway.call(ctx, "GET", "/api/config", nil, &config); err != nil {
		t.Fatal(err)
	}
	if config["node_id"] != "bench-leaf" {
		t.Fatalf("unexpected claimed node %q", config["node_id"])
	}
}
