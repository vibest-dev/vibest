package update

import (
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
)

func proxyFromEnvironment(req *http.Request) (*url.URL, error) {
	proxy := firstEnv("HTTP_PROXY", "http_proxy")
	if req.URL.Scheme == "https" {
		proxy = firstEnv("HTTPS_PROXY", "https_proxy")
	}
	if proxy == "" {
		proxy = firstEnv("ALL_PROXY", "all_proxy")
	}
	if proxy == "" || noProxy(req.URL.Hostname()) {
		return nil, nil
	}
	if !strings.Contains(proxy, "://") {
		proxy = "http://" + proxy
	}
	return url.Parse(proxy)
}

func firstEnv(names ...string) string {
	for _, name := range names {
		if value := os.Getenv(name); value != "" {
			return value
		}
	}
	return ""
}

func noProxy(host string) bool {
	host = strings.ToLower(host)
	ip := net.ParseIP(host)
	for _, entry := range strings.Split(firstEnv("NO_PROXY", "no_proxy"), ",") {
		entry = strings.ToLower(strings.TrimSpace(entry))
		switch {
		case entry == "":
		case entry == "*":
			return true
		case ip != nil:
			if _, network, err := net.ParseCIDR(entry); err == nil && network.Contains(ip) {
				return true
			}
			if other := net.ParseIP(entry); other != nil && other.Equal(ip) {
				return true
			}
		default:
			domain := strings.TrimPrefix(entry, ".")
			if host == domain || strings.HasSuffix(host, "."+domain) {
				return true
			}
		}
	}
	return false
}
