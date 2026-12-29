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
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
)

type scriptedUI struct {
	interactive bool
	input       *bufio.Reader
	asked       strings.Builder
	stdout      []string
	stderr      []string
}

func newScriptedUI(interactive bool, input string) *scriptedUI {
	return &scriptedUI{interactive: interactive, input: bufio.NewReader(strings.NewReader(input))}
}

func (u *scriptedUI) IsInteractive() bool { return u.interactive }

func (u *scriptedUI) AskChoice(prompt string, choices []string) (int, bool) {
	return askChoiceWith(prompt, choices, u.input, &u.asked)
}

func (u *scriptedUI) AskDefault(prompt string, choices []string, preselected int) (int, bool) {
	return askChoiceUsing(prompt, choices, preselected, func(full string) (string, bool) {
		return askLineWith(full, u.input, &u.asked)
	})
}

func (u *scriptedUI) AskConfirm(prompt string, defaultYes bool) bool {
	return askConfirmWith(prompt, defaultYes, u.input, &u.asked)
}

func (u *scriptedUI) WriteStdout(line string) { u.stdout = append(u.stdout, line) }

func (u *scriptedUI) WriteStderr(line string) { u.stderr = append(u.stderr, line) }

func anyLine(lines []string, match func(string) bool) bool {
	for _, line := range lines {
		if match(line) {
			return true
		}
	}
	return false
}

const agentPage = `{"data":[{"agentId":"coordinator","description":"directs the work","plugin":"vibest.agent"},{"agentId":"general","description":"does the work itself","plugin":"vibest.agent"},{"agentId":"reviewer","description":"reviews","plugin":"p"}],"cursor":{},"invalid":[]}`

type scriptedHandler func(method, path, body string) (int, string)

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

func startScriptedServer(t *testing.T, dir string, handler scriptedHandler) string {
	t.Helper()
	return startRequestServer(t, dir, func(request testkit.Request) (int, string) {
		return handler(request.Method, request.Route, request.Body)
	})
}

func startRequestServer(t *testing.T, dir string, handler func(testkit.Request) (int, string)) string {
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
				status, payload := handler(request)
				_ = testkit.WriteJSONResponse(conn, statusLine(status), payload)
			}()
		}
	}()
	return socket
}

func userClient(socket string) *api.Client {
	return api.UnixWithHeaders(socket, api.UserHeaders(nil))
}

func hostEnvIn(dir, releasesURL string) HostEnv {
	return HostEnv{
		Home:        filepath.Join(dir, ".vibest"),
		ConfigDir:   filepath.Join(dir, ".config"),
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

func TestAttachCommandResolvesHCAfterEnvAssignments(t *testing.T) {
	got := attachCommand([]string{"env", "HC_SOCKET=/s.sock", "hc", "attach", "t1"}, "/custom/bin/hc")
	if strings.Join(got, " ") != "env HC_SOCKET=/s.sock /custom/bin/hc attach t1" {
		t.Fatalf("%q", got)
	}
	if got := attachCommand([]string{"rex", "attach", "t1"}, "/custom/bin/hc"); strings.Join(got, " ") != "rex attach t1" {
		t.Fatalf("%q", got)
	}
}

func hcOffline(_, path, _ string) (int, string) {
	if path == "/api/experimental/runtime/doctor" {
		return 200, `{"data":[{"runtime":"hc","status":"offline","name":"hc","checks":[]}],"cursor":{}}`
	}
	return 404, "{}"
}

func TestChooseRuntimeInstallsHCFromReleasesURLStartsItAndSavesDefault(t *testing.T) {
	dir := testkit.TempDir(t)
	script := `#!/bin/sh
set -eu
echo "installer instructions"
echo "installer notice" >&2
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
	env := hostEnvIn(dir, installer.URL)
	started := filepath.Join(env.BinDir, "started")
	socket := startScriptedServer(t, dir, hcOffline)
	ui := newScriptedUI(true, "\n")
	chosen, err := chooseRuntime(userClient(socket), ui, env)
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
	want := "Installing herdr-core…\nherdr-core is installed and running. Add " + env.BinDir + " to your PATH to run hc directly."
	if strings.Join(ui.stdout, "\n") != want || len(ui.stderr) != 0 {
		t.Fatalf("stdout %q, stderr %q", ui.stdout, ui.stderr)
	}
}

func TestWithoutCurlNothingIsAskedOrInstalled(t *testing.T) {
	dir := testkit.TempDir(t)
	t.Setenv("PATH", dir)
	ui := newScriptedUI(true, "\n")
	_, err := chooseRuntime(userClient(startScriptedServer(t, dir, hcOffline)), ui, hostEnvIn(dir, "http://127.0.0.1:1"))
	if err == nil || !strings.Contains(err.Error(), "installing it needs curl") {
		t.Fatalf("%v", err)
	}
	if ui.asked.String() != "" || len(ui.stdout) != 0 {
		t.Fatalf("asked %q, printed %q", ui.asked.String(), ui.stdout)
	}
}

func TestFailedHCStartShowsAllItPrinted(t *testing.T) {
	dir := testkit.TempDir(t)
	env := hostEnvIn(dir, "")
	hc := filepath.Join(env.BinDir, "hc")
	testkit.WriteExecutable(t, hc, "#!/bin/sh\necho 'starting the core'\necho 'the core did not answer' >&2\nexit 1\n")
	err := ensureRuntime(userClient(startScriptedServer(t, dir, hcOffline)), hcRuntime, env)
	if err == nil || err.Error() != "SessionLaunchFailed: "+hc+" server start failed\nstarting the core\nthe core did not answer" {
		t.Fatalf("start: %v", err)
	}
}

func TestFailedHCInstallShowsAllInstallerOutput(t *testing.T) {
	script := []byte("echo 'downloading herdr-core'\necho 'download failed' >&2\nexit 3\n")
	err := runInstallerScript(script, hostEnvIn(testkit.TempDir(t), ""))
	if err == nil || err.Error() != "SessionLaunchFailed: installing herdr-core failed (exit 3)\ndownloading herdr-core\ndownload failed" {
		t.Fatalf("install: %v", err)
	}
}

func TestChooseRuntimeDeclineMultiPickReuseAndNonInteractive(t *testing.T) {
	dir := testkit.TempDir(t)
	offline := startScriptedServer(t, dir, hcOffline)
	env := hostEnvIn(dir, "http://127.0.0.1:1")
	declined := newScriptedUI(true, "n\n")
	_, err := chooseRuntime(userClient(offline), declined, env)
	if want := "vibest opens agents in terminals of herdr-core, which is not installed. Install it now? [Y/n]: "; declined.asked.String() != want {
		t.Fatalf("offered %q", declined.asked.String())
	}
	if err == nil || !strings.Contains(err.Error(), "releases.herdr.dev/core/install.sh") {
		t.Fatalf("decline: %v", err)
	}
	if _, err := os.Stat(filepath.Join(env.Home, "vibest.json")); err == nil {
		t.Fatal("vibest.json written after decline")
	}

	multiDir := testkit.TempDir(t)
	multi := startScriptedServer(t, multiDir, func(_, path, _ string) (int, string) {
		if path == "/api/experimental/runtime/doctor" {
			return 200, `{"data":[{"runtime":"herdr","status":"online","name":"herdr","checks":[]},{"runtime":"rex","status":"online","name":"rex","checks":[]},{"runtime":"hc","status":"online","name":"hc","checks":[]}],"cursor":{}}`
		}
		return 404, "{}"
	})
	multiEnv := hostEnvIn(multiDir, "http://127.0.0.1:1")
	if chosen, err := chooseRuntime(userClient(multi), newScriptedUI(false, ""), multiEnv); err != nil || chosen != "" {
		t.Fatalf("non-interactive: %q %v", chosen, err)
	}
	several := newScriptedUI(true, "2\n\n")
	picked, err := chooseRuntime(userClient(multi), several, multiEnv)
	if want := "defaultVibestRuntime (where agent terminals open):\n  1. hc (herdr-core, current terminal)\n  2. rex\n  3. herdr\nChoose [1]: "; several.asked.String() != want {
		t.Fatalf("asked %q", several.asked.String())
	}
	if err != nil || picked != "rex" {
		t.Fatalf("pick: %q %v", picked, err)
	}
	if saved(t, multiEnv.Home, "defaultVibestRuntime") != "rex" {
		t.Fatal("rex not saved")
	}
	reused, err := chooseRuntime(userClient(multi), newScriptedUI(true, ""), multiEnv)
	if err != nil || reused != "rex" {
		t.Fatalf("reuse: %q %v", reused, err)
	}
}

func TestChooseRuntimeTakesTheOnlyOneAndShowsTheValueItSaves(t *testing.T) {
	for kind, line := range map[string]string{
		"hc":  "defaultVibestRuntime: hc (herdr-core, the only one found)",
		"rex": "defaultVibestRuntime: rex (the only one found)",
	} {
		dir := testkit.TempDir(t)
		socket := startScriptedServer(t, dir, func(_, path, _ string) (int, string) {
			if path == "/api/experimental/runtime/doctor" {
				return 200, `{"data":[{"runtime":"` + kind + `","status":"online","name":"` + kind + `","checks":[]}],"cursor":{}}`
			}
			return 404, "{}"
		})
		env := hostEnvIn(dir, "http://127.0.0.1:1")
		ui := newScriptedUI(true, "")
		chosen, err := chooseRuntime(userClient(socket), ui, env)
		if err != nil || chosen != kind || saved(t, env.Home, "defaultVibestRuntime") != kind {
			t.Fatalf("%s: %q %v", kind, chosen, err)
		}
		if strings.Join(ui.stdout, "\n") != line {
			t.Fatalf("stdout %q", ui.stdout)
		}
	}
}
