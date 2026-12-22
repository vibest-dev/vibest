package cli

import (
	"bufio"
	"net"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func TestConnectServerPingsWithoutCallerHeadersAndDoesNotSwallowHTTPErrors(t *testing.T) {
	dir := testkit.TempDir(t)
	socket := filepath.Join(dir, "vibest.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	var mu sync.Mutex
	var seen []testkit.Request
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
			mu.Lock()
			seen = append(seen, request)
			mu.Unlock()
			body := "{}"
			switch request.Route {
			case "/api/server/ping":
				body = `{"protocol":` + sock.Protocol + `,"version":"` + Version + `"}`
			case "/api/harness":
				body = `{"data":[],"cursor":{}}`
			}
			_ = testkit.WriteJSONResponse(conn, "200 OK", body)
			_ = conn.Close()
		}
	}()
	client, ping, err := connectServerAt(socket, api.UserHeaders(new("prj_1")), false)
	if err != nil {
		t.Fatal(err)
	}
	if ping.Version != Version {
		t.Fatalf("version %q", ping.Version)
	}
	var rows api.HarnessListResponse
	if err := client.GetJSON(api.EndpointHarnessList.Path, &rows); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	recorded := append([]testkit.Request(nil), seen...)
	mu.Unlock()
	if len(recorded) != 2 || recorded[0].Route != "/api/server/ping" || recorded[1].Route != "/api/harness" {
		t.Fatalf("%+v", recorded)
	}
	if _, ok := recorded[0].Headers["vibest-protocol"]; !ok {
		t.Fatal("ping without vibest-protocol")
	}
	for _, name := range []string{"vibest-caller", "vibest-project-id"} {
		if _, ok := recorded[0].Headers[name]; ok {
			t.Fatalf("ping carries %s", name)
		}
	}
	if recorded[1].Headers["vibest-project-id"] != "prj_1" {
		t.Fatalf("%+v", recorded[1].Headers)
	}

	errDir := testkit.TempDir(t)
	failing := startScriptedServer(t, errDir, func(_, _, _ string) (int, string) {
		return 500, `{"message":"ping exploded"}`
	})
	if _, _, err := connectServerAt(failing, api.UserHeaders(nil), true); err == nil || !strings.Contains(err.Error(), "ping exploded") {
		t.Fatalf("500 ping: %v", err)
	}
	_, err = api.Unix(filepath.Join(errDir, "missing.sock")).Ping()
	if apiErr, ok := asAPIError(err); !ok || !apiErr.IsConnectError() {
		t.Fatalf("missing socket: %v", err)
	}
}
