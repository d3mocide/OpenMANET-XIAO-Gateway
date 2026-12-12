package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const registry = "/etc/xiao-gateway"
const leasesFile = "/tmp/dhcp.leases"

type node struct {
	MAC         string `json:"mac"`
	Name        string `json:"name"`
	Fingerprint string `json:"fingerprint"`
	LastSeen    int64  `json:"last_seen"`
	Pending     bool   `json:"pending,omitempty"`
}

type visibleNode struct {
	node
	Address string `json:"address,omitempty"`
}

type request struct {
	MAC         string `json:"mac"`
	Fingerprint string `json:"fingerprint"`
	Password    string `json:"password"`
	Code        string `json:"code"`
	Name        string `json:"name"`
}

type lease struct {
	ip string
}

func currentLeases() (map[string]lease, error) {
	file, err := os.Open(leasesFile)
	if errors.Is(err, os.ErrNotExist) {
		return map[string]lease{}, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()

	result := map[string]lease{}
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) < 3 {
			continue
		}
		expiry, err := strconv.ParseInt(fields[0], 10, 64)
		mac, macErr := net.ParseMAC(fields[1])
		ip := net.ParseIP(fields[2])
		if err == nil && (expiry == 0 || expiry > time.Now().Unix()) &&
			macErr == nil && len(mac) == 6 && ip.To4() != nil && ip.IsPrivate() {
			result[mac.String()] = lease{ip: ip.String()}
		}
	}
	return result, scanner.Err()
}

func readNode(mac string) (node, error) {
	var entry node
	data, err := os.ReadFile(filepath.Join(registry, mac+".json"))
	if err == nil {
		err = json.Unmarshal(data, &entry)
	}
	return entry, err
}

func saveNode(entry node, enroll bool) error {
	if err := os.MkdirAll(registry, 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(registry, ".node-")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	writeErr := json.NewEncoder(file).Encode(entry)
	closeErr := file.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return err
	}
	target := filepath.Join(registry, entry.MAC+".json")
	if enroll {
		// A concurrent enrollment must never replace the registered identity.
		return os.Link(file.Name(), target)
	}
	return os.Rename(file.Name(), target)
}

func listNodes(leases map[string]lease) ([]visibleNode, error) {
	files, err := os.ReadDir(registry)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	result := []visibleNode{}
	for _, file := range files {
		mac, err := net.ParseMAC(strings.TrimSuffix(file.Name(), ".json"))
		if err != nil || len(mac) != 6 || file.Name() != mac.String()+".json" {
			continue
		}
		entry, err := readNode(mac.String())
		if err != nil {
			return nil, err
		}
		result = append(result, visibleNode{entry, leases[entry.MAC].ip})
	}
	return result, nil
}

type gateway struct {
	client *http.Client
	url    string
}

type authStatus struct {
	PasswordSet bool   `json:"password_set"`
	Proof       string `json:"pairing_proof"`
}

func pairingFingerprint(ctx context.Context, ip string, code []byte) (string, error) {
	// The first request carries no credential. Its proof binds the XIAO's
	// certificate to a random secret the operator read off the OLED.
	transport := &http.Transport{TLSClientConfig: &tls.Config{
		MinVersion: tls.VersionTLS12, InsecureSkipVerify: true,
	}}
	defer transport.CloseIdleConnections()
	client := &http.Client{Transport: transport, Timeout: 6 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://"+ip+"/api/auth/status", nil)
	if err != nil {
		return "", err
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var status authStatus
	if resp.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(resp.Body, 2048)).Decode(&status) != nil ||
		status.PasswordSet || status.Proof == "" {
		return "", errors.New("open pairing on the XIAO with a quick BOOT press, then try again")
	}
	if resp.TLS == nil || len(resp.TLS.PeerCertificates) == 0 {
		return "", errors.New("XIAO returned no TLS certificate")
	}
	fingerprint := sha256.Sum256(resp.TLS.PeerCertificates[0].Raw)
	mac := hmac.New(sha256.New, code)
	mac.Write([]byte("xiao-pair-v1"))
	mac.Write(fingerprint[:])
	proof, err := hex.DecodeString(status.Proof)
	if err != nil || !hmac.Equal(proof, mac.Sum(nil)) {
		return "", errors.New("the pairing code did not verify this XIAO")
	}
	return hex.EncodeToString(fingerprint[:]), nil
}

func newGateway(ip, fingerprint string) (*gateway, error) {
	expected, err := hex.DecodeString(strings.ReplaceAll(strings.TrimSpace(fingerprint), ":", ""))
	if err != nil || len(expected) != sha256.Size {
		return nil, errors.New("enter the XIAO's SHA-256 certificate fingerprint")
	}
	jar, err := cookiejar.New(nil)
	if err != nil {
		return nil, err
	}
	transport := &http.Transport{
		TLSClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
			// Existing XIAOs present a self-signed certificate without an IP SAN.
			// Verify its exact SHA-256 fingerprint on every connection instead.
			InsecureSkipVerify: true,
			VerifyConnection: func(state tls.ConnectionState) error {
				if len(state.PeerCertificates) == 0 {
					return errors.New("XIAO returned no TLS certificate")
				}
				actual := sha256.Sum256(state.PeerCertificates[0].Raw)
				if !hmac.Equal(expected, actual[:]) {
					return errors.New("XIAO certificate fingerprint does not match")
				}
				return nil
			},
		},
	}
	return &gateway{
		client: &http.Client{
			Transport: transport, Jar: jar, Timeout: 6 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		url: "https://" + ip,
	}, nil
}

func (g *gateway) call(ctx context.Context, method, path string, body, result any) error {
	var data io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		data = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, g.url+path, data)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := g.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
		if result != nil {
			return json.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(result)
		}
		return nil
	case http.StatusForbidden:
		return errors.New("XIAO rejected uplink access; enable uplink management on the node")
	case http.StatusUnauthorized:
		return errors.New("XIAO rejected the admin password")
	case http.StatusConflict:
		return errors.New("claim the XIAO and set its admin password before enrolling it")
	case http.StatusTooManyRequests:
		return errors.New("XIAO login is temporarily locked")
	default:
		return fmt.Errorf("XIAO returned HTTP %d for %s", resp.StatusCode, path)
	}
}

func (g *gateway) login(ctx context.Context, password string) error {
	var challenge struct {
		Salt       string `json:"salt"`
		Nonce      string `json:"nonce"`
		Iterations int    `json:"iterations"`
	}
	if err := g.call(ctx, "GET", "/api/auth/challenge", nil, &challenge); err != nil {
		return err
	}
	salt, saltErr := hex.DecodeString(challenge.Salt)
	nonce, nonceErr := hex.DecodeString(challenge.Nonce)
	if saltErr != nil || nonceErr != nil || len(salt) != 16 || len(nonce) != 16 ||
		challenge.Iterations < 1 || challenge.Iterations > 1000000 {
		return errors.New("invalid XIAO login challenge")
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, challenge.Iterations, 32)
	if err != nil {
		return err
	}
	proof := hmac.New(sha256.New, key)
	proof.Write(nonce)
	return g.call(ctx, "POST", "/api/auth/login", map[string]string{
		"nonce": challenge.Nonce, "response": hex.EncodeToString(proof.Sum(nil)),
	}, nil)
}

func (g *gateway) claim(ctx context.Context, password, code string) error {
	var offer struct {
		Salt       string `json:"salt"`
		Iterations int    `json:"iterations"`
	}
	if err := g.call(ctx, "GET", "/api/auth/new-salt", nil, &offer); err != nil {
		return err
	}
	salt, err := hex.DecodeString(offer.Salt)
	if err != nil || len(salt) != 16 || offer.Iterations < 1 || offer.Iterations > 1000000 {
		return errors.New("invalid XIAO password setup offer")
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, offer.Iterations, 32)
	if err != nil {
		return err
	}
	return g.call(ctx, "POST", "/api/auth/password", map[string]string{
		"setup_secret": code, "stored_key": hex.EncodeToString(key),
	}, nil)
}

func manage(method string, args request) (any, error) {
	leases, err := currentLeases()
	if err != nil {
		return nil, err
	}
	if method == "nodes" {
		entries, err := listNodes(leases)
		return map[string]any{"nodes": entries}, err
	}

	mac, err := net.ParseMAC(args.MAC)
	if err != nil || len(mac) != 6 {
		return nil, errors.New("select a valid station MAC address")
	}
	address, ok := leases[mac.String()]
	if !ok {
		return nil, errors.New("node has no current Pi DHCP lease")
	}
	if len(args.Password) == 0 || len(args.Password) > 256 {
		return nil, errors.New("enter the XIAO admin password")
	}
	if method == "pair" && len(args.Password) < 12 {
		return nil, errors.New("choose a XIAO admin password of at least 12 bytes")
	}
	if method == "rename" &&
		(strings.TrimSpace(args.Name) == "" || len(args.Name) > 32 || strings.ContainsRune(args.Name, 0)) {
		return nil, errors.New("enter a node name of 1 to 32 bytes")
	}
	if err := os.MkdirAll(registry, 0700); err != nil {
		return nil, err
	}
	lock, err := os.OpenFile(filepath.Join(registry, mac.String()+".lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	defer lock.Close()
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, errors.New("another operation is running for this XIAO")
		}
		return nil, err
	}
	entry, err := readNode(mac.String())
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	switch method {
	case "pair", "enroll":
		if err == nil && !entry.Pending {
			return nil, errors.New("this station is already enrolled")
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
		if method == "enroll" {
			entry = node{MAC: mac.String(), Fingerprint: args.Fingerprint}
		}
	default:
		if err != nil {
			return nil, err
		}
	}
	newEntry := errors.Is(err, os.ErrNotExist)
	var code []byte
	if method == "pair" {
		code, err = hex.DecodeString(strings.Join(strings.Fields(args.Code), ""))
		if err != nil || len(code) != 16 {
			return nil, errors.New("enter all 32 characters shown on the XIAO")
		}
		if newEntry {
			pin, err := pairingFingerprint(ctx, address.ip, code)
			if err != nil {
				return nil, err
			}
			entry = node{MAC: mac.String(), Fingerprint: pin, Pending: true}
			// Save the verified identity before changing the device. A retry
			// can finish safely if the Pi loses its connection after the claim.
			if err := saveNode(entry, true); err != nil {
				return nil, err
			}
		}
	}

	gateway, err := newGateway(address.ip, entry.Fingerprint)
	if err != nil {
		return nil, err
	}
	defer gateway.client.CloseIdleConnections()
	var status authStatus
	if method == "pair" {
		if err := gateway.call(ctx, "GET", "/api/auth/status", nil, &status); err != nil {
			return nil, err
		}
	}
	if method == "pair" && !status.PasswordSet {
		err = gateway.claim(ctx, args.Password, hex.EncodeToString(code))
	} else {
		err = gateway.login(ctx, args.Password)
	}
	if err != nil {
		return nil, err
	}
	defer func() {
		logout, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		gateway.call(logout, "POST", "/api/auth/logout", struct{}{}, nil)
	}()
	if method == "rename" {
		if err := gateway.call(ctx, "POST", "/api/config", map[string]string{"node_id": args.Name}, nil); err != nil {
			return nil, err
		}
	}
	var config struct {
		NodeID string `json:"node_id"`
	}
	if err := gateway.call(ctx, "GET", "/api/config", nil, &config); err != nil {
		return nil, err
	}
	if method == "rename" && config.NodeID != args.Name {
		return nil, errors.New("the XIAO did not report the requested name after saving")
	}
	entry.Name = config.NodeID
	entry.LastSeen = time.Now().Unix()
	entry.Pending = false
	if err := saveNode(entry, method == "enroll" && newEntry); err != nil {
		return nil, err
	}
	return visibleNode{entry, address.ip}, nil
}

func main() {
	out := json.NewEncoder(os.Stdout)
	signatures := map[string]map[string]string{
		"nodes":  {},
		"enroll": {"mac": "", "fingerprint": "", "password": ""},
		"pair":   {"mac": "", "code": "", "password": ""},
		"rename": {"mac": "", "password": "", "name": ""},
	}
	if len(os.Args) == 2 && os.Args[1] == "list" {
		out.Encode(signatures)
		return
	}
	if len(os.Args) != 3 || os.Args[1] != "call" || signatures[os.Args[2]] == nil {
		out.Encode(map[string]string{"error": "unknown management method"})
		return
	}
	var args request
	if err := json.NewDecoder(io.LimitReader(os.Stdin, 4096)).Decode(&args); err != nil {
		out.Encode(map[string]string{"error": "invalid management request"})
		return
	}
	value, err := manage(os.Args[2], args)
	if err != nil {
		out.Encode(map[string]string{"error": err.Error()})
		return
	}
	out.Encode(value)
}
