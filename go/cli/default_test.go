package cli

import (
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func samplePing(latest string) api.PingResult {
	ping := api.PingResult{
		Protocol: new(api.Float(sock.ProtocolNumber())),
		Version:  Version,
		Pid:      new(api.Float(42)),
		Instance: new("inst_1"),
	}
	if latest != "" {
		ping.Update = &api.ServerUpdate{Checked: new(api.Float(1)), Latest: new(latest)}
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

func TestCallerEnvKeepsRecognisedKeysOnly(t *testing.T) {
	env := callerEnvFrom([]string{
		"TERM=xterm",
		"B\xff=ignored",
		"BAD_VAL=\xfeV",
		"HOME=/tmp/home",
		"HERDR_PANE_ID=p1",
		"AWS_SECRET_ACCESS_KEY=secret",
		"REX_BLOCK=b1",
		"HC_TERMINAL_SOCKET=",
	})
	if !reflect.DeepEqual(env, map[string]string{"HC_TERMINAL_SOCKET": "", "HERDR_PANE_ID": "p1", "REX_BLOCK": "b1"}) {
		t.Fatalf("%v", env)
	}
}

func TestResolveRunningHandlesMoveCancelEOFAndNonInteractive(t *testing.T) {
	running := &api.EntryAttachedRunning{SessionId: "sess-1", Harness: "claude", Location: "herdr w1:p1", Runtime: "herdr", Terminal: map[string]string{"id": "w1:p1"}}
	if moved, err := resolveRunning(nil, newOnboardUI(false, "")); moved != nil || err != nil {
		t.Fatalf("none: %v %v", moved, err)
	}
	if moved, err := resolveRunning(running, newOnboardUI(true, "1\n")); err != nil || moved == nil || *moved != "sess-1" {
		t.Fatalf("move: %v %v", moved, err)
	}
	for _, c := range []struct {
		interactive bool
		input       string
	}{{true, "2\n"}, {true, ""}, {false, "1\n"}} {
		_, err := resolveRunning(running, newOnboardUI(c.interactive, c.input))
		if err == nil || !strings.Contains(err.Error(), "session sess-1 (claude) runs in herdr w1:p1") {
			t.Fatalf("%+v: %v", c, err)
		}
	}
}

func TestDefaultAttachToClaimMovesSessionChdirsToItsOwnDirectoryAndPrintsNotices(t *testing.T) {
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
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"terminal","runtime":"herdr","terminal":{"id":"p1"}},"running":{"sessionId":"ses_old","harness":"claude","location":"herdr w1:p2","runtime":"herdr","terminal":{"id":"p2"}}}`
		case "/api/session/claim":
			return 200, `{"sessionId":"ses_old","directory":"/worktrees/ses_old","harnessSessionId":"h1","projectId":"prj_1","runtime":"herdr","routingSummary":"claude / opus","command":{"file":"/usr/local/bin/claude","args":["--resume","h1"],"env":{"VIBEST_SESSION_ID":"ses_old"}}}`
		}
		return 404, "{}"
	})
	ctx := entryContext{Here: "/repo/root/sub", CallerEnv: map[string]string{"TERM": "xterm-256color"}, Env: onboardEnvIn(dir, "http://127.0.0.1:1"), Pid: 9999}
	ui := newOnboardUI(true, "1\n")
	outcome, err := runDefaultWith(onboardClient(socket), samplePing("99.0.0"), entryArgs{Resume: new("ses_o")}, ui, ctx)
	if err != nil {
		t.Fatal(err)
	}
	want := entryOutcome{Exec: true, File: "/usr/local/bin/claude", Args: []string{"--resume", "h1"}, Env: map[string]string{"VIBEST_SESSION_ID": "ses_old"}, Chdir: "/worktrees/ses_old"}
	if !reflect.DeepEqual(outcome, want) {
		t.Fatalf("%+v", outcome)
	}
	if !anyLine(ui.stderr, func(line string) bool { return strings.Contains(line, "vibest 99.0.0 is available") }) {
		t.Fatalf("no update notice: %q", ui.stderr)
	}
	if !anyLine(ui.stderr, func(line string) bool { return line == "session: claude / opus" }) {
		t.Fatalf("no routing: %q", ui.stderr)
	}
	if !anyLine(ui.stdout, func(line string) bool { return line == "session ses_old" }) {
		t.Fatalf("no session id: %q", ui.stdout)
	}
	if len(seen) != 2 || seen[0].path != "/api/session/attach" || seen[1].path != "/api/session/claim" {
		t.Fatalf("%+v", seen)
	}
	attach := parsedBody(t, seen[0].body)
	for key, want := range map[string]string{"sessionId": "ses_o", "harnessSession": "continue"} {
		if value, _ := attach.Get(key); value != want {
			t.Fatalf("attach %s = %v", key, sock.JSON(value))
		}
	}
	claim := parsedBody(t, seen[1].body)
	for key, want := range map[string]string{"sessionId": "ses_old", "harnessSession": `"move"`, "pid": "9999"} {
		if value, _ := claim.Get(key); sock.JSON(value) != want && value != want {
			t.Fatalf("claim %s = %v", key, sock.JSON(value))
		}
	}
	for _, key := range []string{"agent"} {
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
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"launch","runtime":"hc"},"running":null}`
		case "/api/session/launch":
			return 200, `{"sessionId":"ses_new","projectId":"prj_1","runtime":"hc","terminal":{"id":"t1"},"location":"hc t1","attach":["env","HC_SOCKET=/s.sock","hc","attach","t1"],"routingSummary":"claude"}`
		}
		return 404, "{}"
	})
	if err := saveDefaults(env.Home, api.ConfigDefaults{DefaultAgent: new("general")}, newOnboardUI(false, "")); err != nil {
		t.Fatal(err)
	}
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 123}
	detachUI := newOnboardUI(false, "")
	outcome, err := runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{Detach: true}, detachUI, ctx)
	if err != nil || outcome.Exec {
		t.Fatalf("detach: %+v %v", outcome, err)
	}
	if !anyLine(detachUI.stdout, func(line string) bool { return line == "session ses_new is starting in hc t1" }) {
		t.Fatalf("%q", detachUI.stdout)
	}
	if !anyLine(detachUI.stderr, func(line string) bool { return line == "session: claude" }) {
		t.Fatalf("%q", detachUI.stderr)
	}
	outcome, err = runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{}, newOnboardUI(true, ""), ctx)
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
				return 503, `{"_tag":"NoRuntime","message":"no runtime was detected in this environment"}`
			}
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"launch","runtime":` + sock.JSON(runtime) + `},"running":null}`
		case method == "POST" && path == "/api/experimental/runtime/doctor":
			return 200, `{"data":[{"runtime":"hc","status":"online","name":"hc","checks":[]},{"runtime":"rex","status":"online","name":"rex","checks":[]}],"cursor":{}}`
		case method == "GET" && path == "/api/harness":
			return 200, `{"data":[{"harnessId":"claude","binary":"claude","status":{"type":"available"},"listing":{"type":"pending"}},{"harnessId":"pi","binary":"pi","status":{"type":"available"},"listing":{"type":"pending"}}],"cursor":{}}`
		case method == "GET" && path == "/api/agent":
			return 200, agentPage
		case method == "POST" && path == "/api/session/launch":
			mu.Lock()
			launches = append(launches, body)
			mu.Unlock()
			return 200, `{"sessionId":"ses_first","projectId":"prj_1","runtime":"rex","terminal":{"id":"r1"},"location":"rex r1","attach":null}`
		}
		return 404, "{}"
	})
	env := onboardEnvIn(dir, "http://127.0.0.1:1")
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{}, newOnboardUI(false, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "or run vibest onboard") {
		t.Fatalf("non-tty: %v", err)
	}
	outcome, err := runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{}, newOnboardUI(true, "2\ny\n2\ny\n3\n"), ctx)
	if err != nil || outcome.Exec {
		t.Fatalf("%+v %v", outcome, err)
	}
	if saved(t, env.Home, "defaultRuntime") != "rex" || saved(t, env.Home, "defaultHarness") != "pi" || saved(t, env.Home, "defaultAgent") != "reviewer" {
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
	if agent, _ := launch.Get("agent"); agent != "reviewer" {
		t.Fatalf("agent %v", agent)
	}
}

func TestDefaultAgentComesFromTheFlagOrTheSavedDefaultAndIsRequiredWithoutATerminal(t *testing.T) {
	dir := testkit.TempDir(t)
	var mu sync.Mutex
	var launches []string
	agentLists := 0
	socket := startOnboardServer(t, dir, func(method, path, body string) (int, string) {
		switch {
		case method == "POST" && path == "/api/session/attach":
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"launch","runtime":"hc"},"running":null}`
		case method == "GET" && path == "/api/agent":
			agentLists++
			return 200, agentPage
		case method == "POST" && path == "/api/session/launch":
			mu.Lock()
			launches = append(launches, body)
			mu.Unlock()
			return 200, `{"sessionId":"ses_new","projectId":"prj_1","runtime":"hc","terminal":{"id":"t1"},"location":"hc t1","attach":null}`
		}
		return 404, "{}"
	})
	env := onboardEnvIn(dir, "http://127.0.0.1:1")
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{Detach: true}, newOnboardUI(false, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "run vibest onboard") || len(launches) != 0 {
		t.Fatalf("non-tty: %v %q", err, launches)
	}
	if _, err := runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{Detach: true, Agent: new("reviewer")}, newOnboardUI(false, ""), ctx); err != nil {
		t.Fatal(err)
	}
	if err := saveDefaults(env.Home, api.ConfigDefaults{DefaultAgent: new("general")}, newOnboardUI(false, "")); err != nil {
		t.Fatal(err)
	}
	if _, err := runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{Detach: true}, newOnboardUI(false, ""), ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{Detach: true, Agent: new("coordinator")}, newOnboardUI(true, ""), ctx); err != nil {
		t.Fatal(err)
	}
	if agentLists != 0 || len(launches) != 3 {
		t.Fatalf("asked %d times, launches %q", agentLists, launches)
	}
	for i, want := range []string{"reviewer", "", "coordinator"} {
		agent, ok := parsedBody(t, launches[i]).Get("agent")
		if (want == "" && ok) || (want != "" && agent != want) {
			t.Fatalf("launch %d agent %v", i, agent)
		}
	}
}

func TestDefaultSessionLaunchFailedDoesNotStartOnboarding(t *testing.T) {
	dir := testkit.TempDir(t)
	doctors := 0
	socket := startOnboardServer(t, dir, func(method, path, _ string) (int, string) {
		switch {
		case method == "POST" && path == "/api/session/attach":
			return 500, `{"_tag":"SessionLaunchFailed","message":"no runtime was detected in this environment; pass --runtime"}`
		case method == "POST" && path == "/api/experimental/runtime/doctor":
			doctors++
			return 200, `{"data":[],"cursor":{}}`
		}
		return 404, "{}"
	})
	env := onboardEnvIn(dir, "http://127.0.0.1:1")
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{}, newOnboardUI(true, "1\ny\n"), ctx)
	if err == nil || !strings.Contains(err.Error(), "SessionLaunchFailed") || doctors != 0 {
		t.Fatalf("doctors %d: %v", doctors, err)
	}
}

func TestDefaultRefusalsAndBinaryExecutionWithoutCLIFallback(t *testing.T) {
	dir := testkit.TempDir(t)
	startOnboardServer(t, dir, func(method, path, _ string) (int, string) {
		switch {
		case method == "GET" && path == "/api/server/ping":
			version, _ := packageVersion()
			return 200, `{"protocol":` + sock.Protocol + `,"version":"` + version + `"}`
		case method == "POST" && path == "/api/session/attach":
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"terminal","runtime":"herdr","terminal":{"id":"p1"}},"running":null}`
		}
		return 404, "{}"
	})
	socket := filepath.Join(dir, "vibest.sock")
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: onboardEnvIn(dir, "http://127.0.0.1:1"), SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{Session: new("work")}, newOnboardUI(true, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "--runtime-session work names a runtime's session") {
		t.Fatalf("session: %v", err)
	}
	_, err = runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{Resume: new(" ")}, newOnboardUI(true, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "--resume needs a session id") {
		t.Fatalf("empty: %v", err)
	}
	_, err = runDefaultWith(onboardClient(socket), samplePing(""), entryArgs{}, newOnboardUI(false, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "taking over this herdr terminal requires an interactive TTY") {
		t.Fatalf("tty: %v", err)
	}

	bare := baseCommand(dir, vibestBin, dir).run(t)
	if bare.Code != 1 || !strings.Contains(bare.Stderr, "taking over this herdr terminal requires an interactive TTY") {
		t.Fatalf("bare: %+v", bare)
	}
}
