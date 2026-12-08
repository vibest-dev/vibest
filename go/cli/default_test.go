package cli

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func samplePing(agents bool, latest string) api.PingResult {
	ping := api.PingResult{
		Protocol:     new(api.Float(sock.ProtocolNumber())),
		Version:      Version,
		Pid:          new(api.Float(42)),
		Instance:     new("inst_1"),
		Capabilities: map[string]bool{"agents": agents},
	}
	if latest != "" {
		ping.Update = &api.DaemonPingResponseUpdate{Checked: new(api.Float(1)), Latest: new(latest)}
	}
	return ping
}

func parsedBody(t *testing.T, body string) *sock.Object {
	t.Helper()
	value, err := sock.ParseJSON([]byte(body))
	if err != nil {
		t.Fatalf("body %q: %v", body, err)
	}
	object, _ := value.(*sock.Object)
	return object
}

func TestCallerEnvSkipsNonUTF8Entries(t *testing.T) {
	env := callerEnvFrom([]string{"TERM=xterm", "B\xff=ignored", "BAD_VAL=\xfeV", "HOME=/tmp/home"})
	if !reflect.DeepEqual(env, map[string]string{"HOME": "/tmp/home", "TERM": "xterm"}) {
		t.Fatalf("%v", env)
	}
}

func TestResolveRunningHandlesMoveNewCancelEOFAndNonInteractive(t *testing.T) {
	running := &api.SessionAttachResponseRunning{SessionId: "sess-1", Harness: "claude", Place: "herdr w1:p1", Runtime: "herdr", Target: map[string]string{"id": "w1:p1"}}
	if action, err := resolveRunning(nil, newOnboardUI(false, "")); action != nil || err != nil {
		t.Fatalf("none: %v %v", action, err)
	}
	if action, err := resolveRunning(running, newOnboardUI(true, "1\n")); err != nil || *action != (runningAction{Move: true, SessionID: "sess-1"}) {
		t.Fatalf("move: %v %v", action, err)
	}
	if action, err := resolveRunning(running, newOnboardUI(true, "2\n")); err != nil || *action != (runningAction{}) {
		t.Fatalf("new: %v %v", action, err)
	}
	for _, c := range []struct {
		interactive bool
		input       string
	}{{true, "3\n"}, {true, ""}, {false, "1\n"}} {
		_, err := resolveRunning(running, newOnboardUI(c.interactive, c.input))
		if err == nil || !strings.Contains(err.Error(), "session sess-1 (claude) runs in herdr w1:p1") {
			t.Fatalf("%+v: %v", c, err)
		}
	}
}

func TestDefaultAttachToClaimMovesSessionChdirsAndPrintsNotices(t *testing.T) {
	dir := testkit.TempDir(t)
	type call struct{ path, body string }
	var mu sync.Mutex
	var seen []call
	socket := startOnboardServer(t, dir, func(_, path, body string) (int, string) {
		mu.Lock()
		seen = append(seen, call{path, body})
		mu.Unlock()
		switch path {
		case "/api/session/attach":
			return 200, `{"projectId":"prj_1","directory":"/repo/root","hasRoot":true,"place":{"in":"terminal","runtime":"herdr","terminal":{"id":"p1"}},"running":{"sessionId":"ses_old","harness":"claude","place":"herdr w1:p2","runtime":"herdr","target":{"id":"p2"}}}`
		case "/api/session/claim":
			return 200, `{"sessionId":"ses_old","harnessSessionId":"h1","projectId":"prj_1","runtime":"herdr","routing":"claude / opus","command":{"file":"/usr/local/bin/claude","args":["--resume","h1"],"env":{"VIBEST_SESSION_ID":"ses_old"}}}`
		}
		return 404, "{}"
	})
	ctx := entryContext{Here: "/repo/root/sub", CallerEnv: map[string]string{"TERM": "xterm-256color"}, Env: onboardEnvIn(dir, "http://127.0.0.1:1"), Pid: 9999}
	ui := newOnboardUI(true, "1\n")
	outcome, err := runDefaultWith(onboardClient(socket), samplePing(true, "99.0.0"), entryArgs{}, ui, ctx)
	if err != nil {
		t.Fatal(err)
	}
	want := entryOutcome{Exec: true, File: "/usr/local/bin/claude", Args: []string{"--resume", "h1"}, Env: map[string]string{"VIBEST_SESSION_ID": "ses_old"}, Chdir: "/repo/root"}
	if !reflect.DeepEqual(outcome, want) {
		t.Fatalf("%+v", outcome)
	}
	if !anyLine(ui.stderr, func(line string) bool { return strings.Contains(line, "vibest 99.0.0 is available") }) {
		t.Fatalf("no update notice: %q", ui.stderr)
	}
	if !anyLine(ui.stderr, func(line string) bool { return line == "session: claude / opus" }) {
		t.Fatalf("no routing: %q", ui.stderr)
	}
	if len(seen) != 2 || seen[0].path != "/api/session/attach" || seen[1].path != "/api/session/claim" {
		t.Fatalf("%+v", seen)
	}
	claim := parsedBody(t, seen[1].body)
	for key, want := range map[string]string{"sessionId": "ses_old", "move": "true", "fresh": "false", "pid": "9999.0"} {
		if value, _ := claim.Get(key); sock.JSON(value) != want && value != want {
			t.Fatalf("claim %s = %v", key, sock.JSON(value))
		}
	}
	for _, key := range []string{"agent", "agentNamed"} {
		if _, ok := claim.Get(key); ok {
			t.Fatalf("claim carries %s", key)
		}
	}
}

func TestDefaultAttachToLaunchHandlesDetachAndHCAttachCommand(t *testing.T) {
	dir := testkit.TempDir(t)
	env := onboardEnvIn(dir, "http://127.0.0.1:1")
	hcPath := filepath.Join(env.BinDir, "hc")
	testkit.WriteExecutable(t, hcPath, "#!/bin/sh\n")
	socket := startOnboardServer(t, dir, func(_, path, _ string) (int, string) {
		switch path {
		case "/api/session/attach":
			return 200, `{"projectId":"prj_1","directory":"/repo/root","hasRoot":false,"place":{"in":"launch","runtime":"hc"},"running":null}`
		case "/api/session/launch":
			return 200, `{"sessionId":"ses_new","projectId":"prj_1","runtime":"hc","terminal":{"id":"t1"},"place":"hc t1","attach":["env","HC_SOCKET=/s.sock","hc","attach","t1"],"routing":"claude"}`
		}
		return 404, "{}"
	})
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 123}
	detachUI := newOnboardUI(false, "")
	outcome, err := runDefaultWith(onboardClient(socket), samplePing(true, ""), entryArgs{Detach: true}, detachUI, ctx)
	if err != nil || outcome.Exec {
		t.Fatalf("detach: %+v %v", outcome, err)
	}
	if !anyLine(detachUI.stdout, func(line string) bool { return line == "session ses_new is starting in hc t1" }) {
		t.Fatalf("%q", detachUI.stdout)
	}
	if !anyLine(detachUI.stderr, func(line string) bool { return line == "session: claude" }) {
		t.Fatalf("%q", detachUI.stderr)
	}
	outcome, err = runDefaultWith(onboardClient(socket), samplePing(true, ""), entryArgs{}, newOnboardUI(true, ""), ctx)
	if err != nil {
		t.Fatal(err)
	}
	want := entryOutcome{Exec: true, File: "env", Args: []string{"HC_SOCKET=/s.sock", hcPath, "attach", "t1"}, Env: map[string]string{}}
	if !reflect.DeepEqual(outcome, want) {
		t.Fatalf("%+v", outcome)
	}
}

func TestDefaultNoRuntimeDetectedFallsBackToChooseRuntimeAndHarness(t *testing.T) {
	dir := testkit.TempDir(t)
	var mu sync.Mutex
	var launches []string
	socket := startOnboardServer(t, dir, func(method, path, body string) (int, string) {
		switch {
		case method == "POST" && path == "/api/session/attach":
			runtime, ok := parsedBody(t, body).Get("runtime")
			if !ok {
				return 500, `{"_tag":"LaunchFailed","message":"` + noRuntimeDetected + `"}`
			}
			return 200, `{"projectId":"prj_1","directory":"/repo/root","hasRoot":false,"place":{"in":"launch","runtime":` + sock.JSON(runtime) + `},"running":null}`
		case method == "POST" && path == "/api/runtime/doctor":
			return 200, `[{"kind":"hc","status":"online","name":"hc","checks":[]},{"kind":"rex","status":"online","name":"rex","checks":[]}]`
		case method == "GET" && path == "/api/harness":
			return 200, `{"data":[{"id":"claude","binary":"claude","status":{"type":"available"},"listing":{"type":"pending"}},{"id":"pi","binary":"pi","status":{"type":"available"},"listing":{"type":"pending"}}]}`
		case method == "POST" && path == "/api/session/launch":
			mu.Lock()
			launches = append(launches, body)
			mu.Unlock()
			return 200, `{"sessionId":"ses_first","projectId":"prj_1","runtime":"rex","terminal":{"id":"r1"},"place":"rex r1","attach":null}`
		}
		return 404, "{}"
	})
	env := onboardEnvIn(dir, "http://127.0.0.1:1")
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(onboardClient(socket), samplePing(true, ""), entryArgs{}, newOnboardUI(false, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "or run vibest onboard") {
		t.Fatalf("non-tty: %v", err)
	}
	outcome, err := runDefaultWith(onboardClient(socket), samplePing(true, ""), entryArgs{}, newOnboardUI(true, "2\ny\n2\ny\n"), ctx)
	if err != nil || outcome.Exec {
		t.Fatalf("%+v %v", outcome, err)
	}
	if saved(t, env.Home, "defaultRuntime") != "rex" || saved(t, env.Home, "defaultHarness") != "pi" {
		t.Fatal("defaults not saved")
	}
	if len(launches) != 1 {
		t.Fatalf("%q", launches)
	}
	launch := parsedBody(t, launches[0])
	if runtime, _ := launch.Get("runtime"); runtime != "rex" {
		t.Fatalf("runtime %v", runtime)
	}
	if harness, _ := launch.Get("harness"); harness != "pi" {
		t.Fatalf("harness %v", harness)
	}
}

func TestDefaultRefusalsAndBinaryExecutionWithoutCLIFallback(t *testing.T) {
	dir := testkit.TempDir(t)
	startOnboardServer(t, dir, func(method, path, _ string) (int, string) {
		switch {
		case method == "GET" && path == "/api/daemon/ping":
			version, _ := packageVersion()
			return 200, `{"protocol":` + sock.Protocol + `,"version":"` + version + `","capabilities":{"agents":true}}`
		case method == "POST" && path == "/api/session/attach":
			return 200, `{"projectId":"prj_1","directory":"/repo/root","hasRoot":false,"place":{"in":"terminal","runtime":"herdr","terminal":{"id":"p1"}},"running":null}`
		}
		return 404, "{}"
	})
	socket := filepath.Join(dir, "vibest.sock")
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: onboardEnvIn(dir, "http://127.0.0.1:1"), SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(onboardClient(socket), samplePing(false, ""), entryArgs{Agent: new("reviewer")}, newOnboardUI(true, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "this vibestd does not take --agent; run vibest update") {
		t.Fatalf("agent: %v", err)
	}
	_, err = runDefaultWith(onboardClient(socket), samplePing(true, ""), entryArgs{Session: new("work")}, newOnboardUI(true, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "--session work names a runtime's session") {
		t.Fatalf("session: %v", err)
	}
	_, err = runDefaultWith(onboardClient(socket), samplePing(true, ""), entryArgs{}, newOnboardUI(false, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "taking over this herdr terminal requires an interactive TTY") {
		t.Fatalf("tty: %v", err)
	}

	missing := filepath.Join(dir, "must-not-exec")
	agent := baseCommand(dir, missing, dir).with("VIBEST_SESSION_ID=ses_agent").run(t)
	if agent.Code != 1 || agent.Stdout != "" || !strings.Contains(agent.Stderr, "Forbidden: an agent may not run vibest;") {
		t.Fatalf("agent: %+v", agent)
	}
	bare := baseCommand(dir, missing, dir).with("VIBEST_NO_UPDATE_CHECK=1").run(t)
	if bare.Code != 1 || !strings.Contains(bare.Stderr, "taking over this herdr terminal requires an interactive TTY") {
		t.Fatalf("bare: %+v", bare)
	}
	if _, err := os.Stat(missing); err == nil {
		t.Fatal("server exec ran")
	}
}
