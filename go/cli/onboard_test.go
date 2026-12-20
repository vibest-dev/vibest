package cli

import (
	"bufio"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

type onboardUI struct {
	interactive bool
	input       *bufio.Reader
	stdout      []string
	stderr      []string
}

func newOnboardUI(interactive bool, input string) *onboardUI {
	return &onboardUI{interactive: interactive, input: bufio.NewReader(strings.NewReader(input))}
}

func (u *onboardUI) IsInteractive() bool { return u.interactive }

func (u *onboardUI) AskChoice(prompt string, choices []string) (int, bool) {
	return askChoiceWith(prompt, choices, u.input, io.Discard)
}

func (u *onboardUI) AskDefault(prompt string, choices []string, preselected int) (int, bool) {
	return askChoiceUsing(prompt, choices, preselected, func(full string) (string, bool) {
		return askLineWith(full, u.input, io.Discard)
	})
}

func (u *onboardUI) AskConfirm(prompt string, defaultYes bool) bool {
	return askConfirmWith(prompt, defaultYes, u.input, io.Discard)
}

func (u *onboardUI) WriteStdout(line string) { u.stdout = append(u.stdout, line) }

func (u *onboardUI) WriteStderr(line string) { u.stderr = append(u.stderr, line) }

func anyLine(lines []string, match func(string) bool) bool {
	for _, line := range lines {
		if match(line) {
			return true
		}
	}
	return false
}

const agentPage = `{"data":[{"agentId":"reviewer","description":"reviews","plugin":"p"},{"agentId":"general","description":"does the work itself","plugin":"vibest.agent"},{"agentId":"coordinator","description":"directs the work","plugin":"vibest.agent"}],"cursor":{},"invalid":[]}`

type onboardHandler func(method, path, body string) (int, string)

func statusLine(status int) string {
	switch status {
	case 200:
		return "200 OK"
	case 204:
		return "204 No Content"
	case 404:
		return "404 Not Found"
	}
	return strconv.Itoa(status) + " Error"
}

func startOnboardServer(t *testing.T, dir string, handler onboardHandler) string {
	t.Helper()
	socket := filepath.Join(dir, "vibest.sock")
	_ = os.Remove(socket)
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				request, err := testkit.ReadHTTPRequest(bufio.NewReader(conn))
				if err != nil {
					return
				}
				if request.Route == "/api/project/location" {
					_ = testkit.WriteJSONResponse(conn, "200 OK", `{"projectId":"prj_1","directory":"/repo/root","archivedAt":null,"repositories":[]}`)
					return
				}
				status, payload := handler(request.Method, request.Route, request.Body)
				_ = testkit.WriteJSONResponse(conn, statusLine(status), payload)
			}()
		}
	}()
	return socket
}

func onboardClient(socket string) *api.Client {
	return api.UnixWithHeaders(socket, api.UserHeaders(nil))
}

func onboardEnvIn(dir, releasesURL string) OnboardEnv {
	return OnboardEnv{
		Home:        filepath.Join(dir, ".vibest"),
		PathEnv:     "/usr/bin:/bin",
		BinDir:      filepath.Join(dir, ".local/bin"),
		HCVersion:   "0.1.22",
		ReleasesURL: releasesURL,
	}
}

func saved(t *testing.T, home, key string) string {
	t.Helper()
	defaults := savedDefaults(home)
	value, _ := setting(map[string]*string{"defaultVibestHarness": defaults.DefaultVibestHarness, "defaultVibestRuntime": defaults.DefaultVibestRuntime, "defaultVibestAgent": defaults.DefaultVibestAgent}[key])
	return value
}

func TestSavedSettingReadsEachDefaultOnItsOwn(t *testing.T) {
	dir := testkit.TempDir(t)
	home := filepath.Join(dir, ".vibest")
	if err := os.MkdirAll(home, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, "vibest.json"), []byte(`{"defaultVibestRuntime":"rex","defaultVibestHarness":42}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if saved(t, home, "defaultVibestRuntime") != "rex" {
		t.Fatal("defaultVibestRuntime")
	}
	if text, ok := setting(savedDefaults(home).DefaultVibestHarness); ok || text != "" {
		t.Fatalf("defaultVibestHarness %q %v", text, ok)
	}
}

func TestJSONCReadsCommentsAndTrailingCommasAndSaveRefusesNonPlainJSON(t *testing.T) {
	dir := testkit.TempDir(t)
	home := filepath.Join(dir, ".vibest")
	if err := os.MkdirAll(home, 0o755); err != nil {
		t.Fatal(err)
	}
	config := filepath.Join(home, "vibest.json")
	jsonc := "// mine\n{ \"url\": \"https://a//b/*c*/\", \"defaultVibestRuntime\": \"rex\", /* agent */ \"defaultVibestHarness\": \"pi\", }\n"
	if err := os.WriteFile(config, []byte(jsonc), 0o644); err != nil {
		t.Fatal(err)
	}
	stripped, ok := stripJSONC(jsonc)
	if !ok {
		t.Fatal("strip jsonc")
	}
	parsed, err := sock.ParseJSON([]byte(stripped))
	if err != nil {
		t.Fatalf("parse stripped %q: %v", stripped, err)
	}
	if url, _ := parsed.(*sock.Object).Get("url"); url != "https://a//b/*c*/" {
		t.Fatalf("url %v", url)
	}
	if saved(t, home, "defaultVibestRuntime") != "rex" || saved(t, home, "defaultVibestHarness") != "pi" {
		t.Fatal("saved settings not read")
	}
	ui := newOnboardUI(true, "")
	if err := saveDefaults(home, api.ConfigDefaults{DefaultVibestRuntime: new("hc")}, ui); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(config); string(data) != jsonc {
		t.Fatalf("jsonc changed: %q", data)
	}
	if !anyLine(ui.stderr, func(line string) bool { return strings.Contains(line, "is not plain JSON, so it was left as it is") }) {
		t.Fatalf("stderr %q", ui.stderr)
	}
	plain := filepath.Join(dir, "plain")
	if err := os.MkdirAll(plain, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(plain, "vibest.json"), []byte(`{"plugins":["-vibest.idle-stop"],"logLevel":"debug"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := saveDefaults(plain, api.ConfigDefaults{DefaultVibestRuntime: new("rex")}, ui); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(filepath.Join(plain, "vibest.json"))
	want := "{\n  \"plugins\": [\n    \"-vibest.idle-stop\"\n  ],\n  \"logLevel\": \"debug\",\n  \"defaultVibestRuntime\": \"rex\"\n}\n"
	if string(data) != want {
		t.Fatalf("saved %q", data)
	}
}

func TestAttachCommandResolvesHCAfterEnvAssignments(t *testing.T) {
	got := attachCommand([]string{"env", "HC_SOCKET=/s.sock", "hc", "attach", "t1"}, "/custom/bin/hc")
	if strings.Join(got, " ") != "env HC_SOCKET=/s.sock /custom/bin/hc attach t1" {
		t.Fatalf("%q", got)
	}
	if got := attachCommand([]string{"rex", "attach", "t1"}, "/custom/bin/hc"); strings.Join(got, " ") != "rex attach t1" {
		t.Fatalf("%q", got)
	}
}

func TestChooseRuntimeInstallsHCFromReleasesURLStartsItAndSavesDefault(t *testing.T) {
	dir := testkit.TempDir(t)
	script := `#!/bin/sh
set -eu
[ "$HC_VERSION" = 0.1.22 ] || { echo "wrong HC_VERSION $HC_VERSION" >&2; exit 3; }
mkdir -p "$HC_INSTALL_DIR"
cat > "$HC_INSTALL_DIR/herdr-core" <<'EOF'
#!/bin/sh
[ "$1 $2" = "server start" ] && : > "$(dirname "$0")/started"
EOF
chmod 755 "$HC_INSTALL_DIR/herdr-core"
ln -s herdr-core "$HC_INSTALL_DIR/hc"
`
	installer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" && r.URL.Path == "/core/install.sh" {
			_, _ = io.WriteString(w, script)
			return
		}
		http.NotFound(w, r)
	}))
	defer installer.Close()
	env := onboardEnvIn(dir, installer.URL)
	started := filepath.Join(env.BinDir, "started")
	socket := startOnboardServer(t, dir, func(_, path, _ string) (int, string) {
		if path == "/api/experimental/runtime/doctor" {
			status := "offline"
			if _, err := os.Stat(started); err == nil {
				status = "online"
			}
			return 200, `{"data":[{"runtime":"hc","status":"` + status + `","name":"hc","checks":[]}],"cursor":{}}`
		}
		return 404, "{}"
	})
	ui := newOnboardUI(true, "y\n")
	chosen, err := chooseRuntime(onboardClient(socket), ui, env, true)
	if err != nil {
		t.Fatal(err)
	}
	if chosen != "hc" {
		t.Fatalf("chosen %q", chosen)
	}
	if _, err := os.Stat(started); err != nil {
		t.Fatal("hc server start did not run")
	}
	if _, err := os.Stat(filepath.Join(env.BinDir, "hc")); err != nil {
		t.Fatal("hc not installed")
	}
	if saved(t, env.Home, "defaultVibestRuntime") != "hc" {
		t.Fatal("default runtime not saved")
	}
	if !anyLine(ui.stdout, func(line string) bool { return strings.Contains(line, "to your PATH to run hc directly") }) {
		t.Fatalf("stdout %q", ui.stdout)
	}
}

func TestChooseRuntimeDeclineMultiPickReuseAndNonInteractive(t *testing.T) {
	dir := testkit.TempDir(t)
	offline := startOnboardServer(t, dir, func(_, path, _ string) (int, string) {
		if path == "/api/experimental/runtime/doctor" {
			return 200, `{"data":[{"runtime":"hc","status":"offline","name":"hc","checks":[]}],"cursor":{}}`
		}
		return 404, "{}"
	})
	env := onboardEnvIn(dir, "http://127.0.0.1:1")
	_, err := chooseRuntime(onboardClient(offline), newOnboardUI(true, "\n"), env, true)
	if err == nil || !strings.Contains(err.Error(), "releases.herdr.dev/core/install.sh") {
		t.Fatalf("decline: %v", err)
	}
	if _, err := os.Stat(filepath.Join(env.Home, "vibest.json")); err == nil {
		t.Fatal("vibest.json written after decline")
	}

	multiDir := testkit.TempDir(t)
	multi := startOnboardServer(t, multiDir, func(_, path, _ string) (int, string) {
		if path == "/api/experimental/runtime/doctor" {
			return 200, `{"data":[{"runtime":"herdr","status":"online","name":"herdr","checks":[]},{"runtime":"rex","status":"online","name":"rex","checks":[]},{"runtime":"hc","status":"online","name":"hc","checks":[]}],"cursor":{}}`
		}
		return 404, "{}"
	})
	multiEnv := onboardEnvIn(multiDir, "http://127.0.0.1:1")
	if chosen, err := chooseRuntime(onboardClient(multi), newOnboardUI(false, ""), multiEnv, true); err != nil || chosen != "" {
		t.Fatalf("non-interactive: %q %v", chosen, err)
	}
	picked, err := chooseRuntime(onboardClient(multi), newOnboardUI(true, "2\n\n"), multiEnv, true)
	if err != nil || picked != "rex" {
		t.Fatalf("pick: %q %v", picked, err)
	}
	if saved(t, multiEnv.Home, "defaultVibestRuntime") != "rex" {
		t.Fatal("rex not saved")
	}
	reused, err := chooseRuntime(onboardClient(multi), newOnboardUI(true, ""), multiEnv, true)
	if err != nil || reused != "rex" {
		t.Fatalf("reuse: %q %v", reused, err)
	}
}

func TestOnboardRefusesNonInteractiveAndSavesRuntimeAndHarness(t *testing.T) {
	dir := testkit.TempDir(t)
	var mu sync.Mutex
	var installed []string
	socket := startOnboardServer(t, dir, func(method, path, body string) (int, string) {
		switch {
		case method == "POST" && path == "/api/experimental/runtime/doctor":
			return 200, `{"data":[{"runtime":"hc","status":"online","name":"hc","checks":[]}],"cursor":{}}`
		case method == "GET" && strings.HasSuffix(path, "/setup") && path != "/api/experimental/harness/claude/setup":
			return 200, `{"data":[],"cursor":{}}`
		case method == "GET" && path == "/api/experimental/harness/claude/setup":
			return 200, `{"data":[{"harness":"agy","description":"Register the plugin","file":"/h/.gemini/config/plugins.json","before":"{\"entries\":[]}","after":"{\"entries\":[{\"path\":\"/p\"}]}"}],"cursor":{}}`
		case method == "POST" && path == "/api/experimental/harness/agy/setup":
			mu.Lock()
			installed = append(installed, body)
			mu.Unlock()
			return 204, ""
		case method == "GET" && path == "/api/harness":
			return 200, `{"data":[{"harnessId":"claude","binary":"claude","status":{"type":"available"},"listing":{"type":"pending"}},{"harnessId":"pi","binary":"pi","status":{"type":"available"},"listing":{"type":"pending"}}],"cursor":{}}`
		case method == "GET" && path == "/api/agent":
			return 200, agentPage
		}
		return 404, "{}"
	})
	env := onboardEnvIn(dir, "http://127.0.0.1:1")
	err := runOnboardWith(onboardClient(socket), newOnboardUI(false, ""), env)
	if err == nil || !strings.Contains(err.Error(), "vibest onboard asks questions") {
		t.Fatalf("non-interactive: %v", err)
	}
	ui := newOnboardUI(true, "\ny\n2\n")
	if err := runOnboardWith(onboardClient(socket), ui, env); err != nil {
		t.Fatal(err)
	}
	if saved(t, env.Home, "defaultVibestRuntime") != "hc" || saved(t, env.Home, "defaultVibestHarness") != "pi" || saved(t, env.Home, "defaultVibestAgent") != "general" {
		t.Fatal("defaults not saved")
	}
	if len(installed) != 1 {
		t.Fatalf("installs %q", installed)
	}
	want := []string{
		"Set your vibest defaults (saved in " + filepath.Join(dir, ".vibest", "vibest.json") + "; change them any time):",
		"Default runtime: herdr-core (the only one found)",
		"Saved defaults:\n  agent    general\n  harness  pi\n  runtime  herdr-core\nRun vibest in any git repository to start.",
	}
	for _, line := range want {
		if !anyLine(ui.stdout, func(got string) bool { return got == line }) {
			t.Fatalf("missing %q in %q", line, ui.stdout)
		}
	}
	if err := runOnboardWith(onboardClient(socket), newOnboardUI(true, "\ny\n\n"), env); err != nil {
		t.Fatal(err)
	}
	if saved(t, env.Home, "defaultVibestHarness") != "pi" {
		t.Fatal("Enter did not keep the saved harness")
	}
}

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
	failing := startOnboardServer(t, errDir, func(_, _, _ string) (int, string) {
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

func TestOnboardFailsWithoutAUsableHarnessOrAPlainConfig(t *testing.T) {
	dir := testkit.TempDir(t)
	socket := startOnboardServer(t, dir, func(method, path, body string) (int, string) {
		switch {
		case method == "POST" && path == "/api/experimental/runtime/doctor":
			return 200, `{"data":[{"runtime":"hc","status":"online","name":"hc","checks":[]}],"cursor":{}}`
		case method == "GET" && strings.HasSuffix(path, "/setup"):
			return 200, `{"data":[],"cursor":{}}`
		case method == "GET" && path == "/api/harness":
			return 200, `{"data":[{"harnessId":"claude","binary":"claude","status":{"type":"missing","message":"claude is not on PATH"},"listing":{"type":"pending"}}],"cursor":{}}`
		case method == "GET" && path == "/api/agent":
			return 200, agentPage
		}
		return 404, "{}"
	})
	env := onboardEnvIn(dir, "http://127.0.0.1:1")
	ui := newOnboardUI(true, "\n")
	err := runOnboardWith(onboardClient(socket), ui, env)
	if err == nil || !strings.Contains(err.Error(), "no harness can start on this machine: install Claude Code") {
		t.Fatalf("no harness: %v", err)
	}
	if anyLine(ui.stdout, func(line string) bool { return strings.Contains(line, "Saved defaults") }) {
		t.Fatalf("summary printed without a harness: %q", ui.stdout)
	}

	config := filepath.Join(env.Home, "vibest.json")
	commented := "// mine\n{ \"defaultVibestAgent\": \"general\" }\n"
	if err := os.WriteFile(config, []byte(commented), 0o644); err != nil {
		t.Fatal(err)
	}
	err = runOnboardWith(onboardClient(socket), newOnboardUI(true, "\n"), env)
	if err == nil || !strings.Contains(err.Error(), "has comments or is not plain JSON, so vibest onboard cannot save defaultVibestAgent, defaultVibestHarness or defaultVibestRuntime") {
		t.Fatalf("commented config: %v", err)
	}
	if data, _ := os.ReadFile(config); string(data) != commented {
		t.Fatalf("config changed: %q", data)
	}
}
