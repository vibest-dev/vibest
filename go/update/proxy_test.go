package update

import (
	"net/http"
	"testing"
)

func TestAllProxyIsUsedUnlessNoProxyMatches(t *testing.T) {
	for _, name := range []string{"HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "ALL_PROXY"} {
		t.Setenv(name, "")
	}
	t.Setenv("all_proxy", "socks5://127.0.0.1:7890")
	t.Setenv("NO_PROXY", "localhost,.internal.example")
	for host, want := range map[string]string{
		"github.com":         "socks5://127.0.0.1:7890",
		"a.internal.example": "",
		"localhost":          "",
		"registry.npmjs.org": "socks5://127.0.0.1:7890",
	} {
		req, _ := http.NewRequest("GET", "https://"+host+"/x", nil)
		proxy, err := proxyFromEnvironment(req)
		got := ""
		if proxy != nil {
			got = proxy.String()
		}
		if err != nil || got != want {
			t.Fatalf("%s: %q %v", host, got, err)
		}
	}
}
