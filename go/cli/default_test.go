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
	if moved, err := resolveRunning(nil, nil, newScriptedUI(false, "")); moved != nil || err != nil {
		t.Fatalf("none: %v %v", moved, err)
	}
	moveUI := newScriptedUI(true, "1\n")
	if moved, err := resolveRunning(running, nil, moveUI); err != nil || moved == nil || *moved != "sess-1" {
		t.Fatalf("move: %v %v", moved, err)
	}
	if asked := moveUI.asked.String(); !strings.HasPrefix(asked, "This conversation (sess-1, claude) is open in herdr w1:p1.\n") {
		t.Fatalf("prompt: %q", asked)
	}
	for harness, says := range map[string]bool{"claude": false, "pi": true} {
		ui := newScriptedUI(true, "1\n")
		if _, err := resolveRunning(running, &harness, ui); err != nil {
			t.Fatal(err)
		}
		if asked := ui.asked.String(); strings.Contains(asked, " pi continues it with this session's task, messages and replies so far.") != says {
			t.Fatalf("%s: %q", harness, asked)
		}
	}
	for _, c := range []struct {
		interactive bool
		input       string
	}{{true, "2\n"}, {true, ""}, {false, "1\n"}} {
		_, err := resolveRunning(running, nil, newScriptedUI(c.interactive, c.input))
		if err == nil || !strings.Contains(err.Error(), "session sess-1 (claude) runs in herdr w1:p1") {
			t.Fatalf("%+v: %v", c, err)
		}
	}
}

func TestDefaultAttachToClaimMovesSessionChdirsToItsOwnDirectoryAndPrintsNotices(t *testing.T) {
	dir := testkit.TempDir(t)
	type call struct{ path, body, directory string }
	var mu sync.Mutex
	var seen []call
	socket := startRequestServer(t, dir, func(request testkit.Request) (int, string) {
		mu.Lock()
		seen = append(seen, call{request.Route, request.Body, request.Headers[sock.HeaderDirectory]})
		mu.Unlock()
		switch request.Route {
		case "/api/session/attach":
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"terminal","runtime":"herdr","terminal":{"id":"p1"}},"running":{"sessionId":"ses_old","harness":"claude","location":"herdr w1:p2","runtime":"herdr","terminal":{"id":"p2"}}}`
		case "/api/session/claim":
			return 200, `{"sessionId":"ses_old","directory":"/worktrees/ses_old","harnessSessionId":"h1","projectId":"prj_1","runtime":"herdr","routingSummary":"claude / opus","command":{"file":"/usr/local/bin/claude","args":["--resume","h1"],"env":{"VIBEST_SESSION_ID":"ses_old"}}}`
		}
		return 404, "{}"
	})
	ctx := entryContext{Here: "/repo/root/sub", CallerEnv: map[string]string{"TERM": "xterm-256color"}, Env: hostEnvIn(dir, "http://127.0.0.1:1"), Pid: 9999}
	ui := newScriptedUI(true, "1\n")
	outcome, err := runDefaultWith(userClient(socket), samplePing("99.0.0"), entryArgs{Resume: new("ses_o")}, ui, ctx)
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
	for _, sent := range seen {
		if sent.directory != ctx.Here {
			t.Fatalf("%s says the person is in %q", sent.path, sent.directory)
		}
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
	env := hostEnvIn(dir, "http://127.0.0.1:1")
	hcPath := filepath.Join(env.BinDir, "hc")
	testkit.WriteExecutable(t, hcPath, "#!/bin/sh\n")
	socket := startScriptedServer(t, dir, func(_, path, _ string) (int, string) {
		switch path {
		case "/api/session/attach":
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"launch","runtime":"hc"},"running":null}`
		case "/api/session/launch":
			return 200, `{"sessionId":"ses_new","projectId":"prj_1","runtime":"hc","terminal":{"id":"t1"},"location":"hc t1","attach":["env","HC_SOCKET=/s.sock","hc","attach","t1"],"routingSummary":"claude"}`
		case "/api/agent":
			return 200, agentPage
		}
		return 404, "{}"
	})
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 123}
	detachUI := newScriptedUI(false, "")
	outcome, err := runDefaultWith(userClient(socket), samplePing(""), entryArgs{Detach: true}, detachUI, ctx)
	if err != nil || outcome.Exec {
		t.Fatalf("detach: %+v %v", outcome, err)
	}
	if !anyLine(detachUI.stdout, func(line string) bool { return line == "session ses_new is starting in hc t1" }) {
		t.Fatalf("%q", detachUI.stdout)
	}
	if !anyLine(detachUI.stderr, func(line string) bool { return line == "session: claude" }) {
		t.Fatalf("%q", detachUI.stderr)
	}
	attachUI := newScriptedUI(true, "")
	outcome, err = runDefaultWith(userClient(socket), samplePing(""), entryArgs{Agent: new("general")}, attachUI, ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !anyLine(attachUI.stdout, func(line string) bool {
		return line == `session ses_new is starting in hc t1; Ctrl+\ leaves it running`
	}) {
		t.Fatalf("%q", attachUI.stdout)
	}
	want := entryOutcome{Exec: true, File: "env", Args: []string{"HC_SOCKET=/s.sock", hcPath, "attach", "t1"}, Env: map[string]string{}}
	if !reflect.DeepEqual(outcome, want) {
		t.Fatalf("%+v", outcome)
	}

	hcConfig := filepath.Join(env.ConfigDir, "herdr-core", "config.toml")
	if err := os.MkdirAll(filepath.Dir(hcConfig), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		toml string
		want string
	}{
		{"detach_key = \"ctrl+]\"\n", "session ses_new is starting in hc t1"},
		{"detach_key = 'ctrl+]'\n", "session ses_new is starting in hc t1"},
		{"detach_key = \"ctrl+\\\\\"\n", `session ses_new is starting in hc t1; Ctrl+\ leaves it running`},
		{"detach_key = 'ctrl+\\'\n", `session ses_new is starting in hc t1; Ctrl+\ leaves it running`},
		{"[other]\ndetach_key = \"ctrl+]\"\n", `session ses_new is starting in hc t1; Ctrl+\ leaves it running`},
	} {
		if err := os.WriteFile(hcConfig, []byte(tc.toml), 0o644); err != nil {
			t.Fatal(err)
		}
		ui := newScriptedUI(true, "")
		if _, err := runDefaultWith(userClient(socket), samplePing(""), entryArgs{Agent: new("general")}, ui, ctx); err != nil {
			t.Fatal(err)
		}
		if !anyLine(ui.stdout, func(line string) bool { return line == tc.want }) {
			t.Fatalf("%q: got %q, want %q", tc.toml, ui.stdout, tc.want)
		}
	}

	otherSocket := startScriptedServer(t, testkit.TempDir(t), func(_, path, _ string) (int, string) {
		switch path {
		case "/api/session/attach":
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"launch","runtime":"herdr"},"running":null}`
		case "/api/session/launch":
			return 200, `{"sessionId":"ses_new","projectId":"prj_1","runtime":"herdr","terminal":{"id":"p1"},"location":"herdr w1:p1","attach":["herdr","attach","p1"]}`
		}
		return 404, "{}"
	})
	otherUI := newScriptedUI(true, "")
	if _, err := runDefaultWith(userClient(otherSocket), samplePing(""), entryArgs{Agent: new("general")}, otherUI, ctx); err != nil {
		t.Fatal(err)
	}
	if !anyLine(otherUI.stdout, func(line string) bool { return line == "session ses_new is starting in herdr w1:p1" }) {
		t.Fatalf("non-hc runtime: %q", otherUI.stdout)
	}
}

func TestDefaultNoRuntimeDetectedFallsBackToChooseRuntimeAndSendsNoHarnessOfItsOwn(t *testing.T) {
	dir := testkit.TempDir(t)
	var mu sync.Mutex
	var launches []string
	socket := startScriptedServer(t, dir, func(method, path, body string) (int, string) {
		switch {
		case method == "POST" && path == "/api/session/attach":
			runtime, ok := parsedBody(t, body).Get("runtime")
			if !ok {
				return 503, `{"_tag":"NoRuntime","message":"no runtime was detected in this environment"}`
			}
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"launch","runtime":` + sock.JSON(runtime) + `},"running":null}`
		case method == "POST" && path == "/api/experimental/runtime/doctor":
			return 200, `{"data":[{"runtime":"hc","status":"online","name":"hc","checks":[]},{"runtime":"rex","status":"online","name":"rex","checks":[]}],"cursor":{}}`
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
	env := hostEnvIn(dir, "http://127.0.0.1:1")
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(userClient(socket), samplePing(""), entryArgs{}, newScriptedUI(false, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "or save one with vibest config set defaultVibestRuntime <runtime>") {
		t.Fatalf("non-tty: %v", err)
	}
	if err := saveDefaults(env.Home, api.ConfigDefaults{DefaultVibestHarness: new("pi")}, newScriptedUI(false, "")); err != nil {
		t.Fatal(err)
	}
	outcome, err := runDefaultWith(userClient(socket), samplePing(""), entryArgs{}, newScriptedUI(true, "2\n3\n"), ctx)
	if err != nil || outcome.Exec {
		t.Fatalf("%+v %v", outcome, err)
	}
	if saved(t, env.Home, "defaultVibestRuntime") != "rex" || saved(t, env.Home, "defaultVibestHarness") != "pi" || saved(t, env.Home, "defaultVibestAgent") != "" {
		t.Fatal("more than the runtime was saved")
	}
	if len(launches) != 1 {
		t.Fatalf("%q", launches)
	}
	launch := parsedBody(t, launches[0])
	if runtime, _ := launch.Get("runtime"); runtime != "rex" {
		t.Fatalf("runtime %v", runtime)
	}
	if harness, ok := launch.Get("harness"); ok {
		t.Fatalf("the CLI chose a harness: %v", harness)
	}
	if agent, _ := launch.Get("agent"); agent != "reviewer" {
		t.Fatalf("agent %v", agent)
	}
}

func TestDefaultAgentIsAskedForOnATerminalOnlyWhileNoDefaultIsSet(t *testing.T) {
	dir := testkit.TempDir(t)
	var mu sync.Mutex
	var launches []string
	agentLists := 0
	socket := startScriptedServer(t, dir, func(method, path, body string) (int, string) {
		mu.Lock()
		defer mu.Unlock()
		switch {
		case method == "POST" && path == "/api/session/attach":
			return 200, `{"projectId":"prj_1","directory":"/repo/root","place":{"type":"launch","runtime":"hc"},"running":null}`
		case method == "GET" && path == "/api/agent":
			agentLists++
			return 200, agentPage
		case method == "POST" && path == "/api/session/launch":
			launches = append(launches, body)
			return 200, `{"sessionId":"ses_new","projectId":"prj_1","runtime":"hc","terminal":{"id":"t1"},"location":"hc t1","attach":null}`
		}
		return 404, "{}"
	})
	env := hostEnvIn(dir, "http://127.0.0.1:1")
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 1}
	if err := saveDefaults(env.Home, api.ConfigDefaults{DefaultVibestHarness: new("pi")}, newScriptedUI(false, "")); err != nil {
		t.Fatal(err)
	}
	start := func(cmd entryArgs, ui *scriptedUI) {
		t.Helper()
		if _, err := runDefaultWith(userClient(socket), samplePing(""), cmd, ui, ctx); err != nil {
			t.Fatal(err)
		}
	}
	start(entryArgs{Detach: true}, newScriptedUI(false, ""))
	start(entryArgs{Detach: true}, newScriptedUI(true, "\n"))
	start(entryArgs{Detach: true, Agent: new("reviewer")}, newScriptedUI(true, ""))
	if err := saveDefaults(env.Home, api.ConfigDefaults{DefaultVibestAgent: new("reviewer")}, newScriptedUI(false, "")); err != nil {
		t.Fatal(err)
	}
	start(entryArgs{Detach: true}, newScriptedUI(true, ""))
	start(entryArgs{Detach: true, Agent: new("general")}, newScriptedUI(true, ""))
	start(entryArgs{Detach: true}, newScriptedUI(false, ""))
	if agentLists != 1 || len(launches) != 6 {
		t.Fatalf("listed %d times, launches %q", agentLists, launches)
	}
	for i, want := range []string{"", "coordinator", "reviewer", "", "general", ""} {
		agent, ok := parsedBody(t, launches[i]).Get("agent")
		if (want == "" && ok) || (want != "" && agent != want) {
			t.Fatalf("launch %d agent %v", i, agent)
		}
	}
}

func TestDefaultPromptGoesToLaunchAndClaim(t *testing.T) {
	dir := testkit.TempDir(t)
	var mu sync.Mutex
	bodies := map[string]string{}
	place := ""
	socket := startScriptedServer(t, dir, func(method, path, body string) (int, string) {
		mu.Lock()
		defer mu.Unlock()
		bodies[path] = body
		switch {
		case method == "POST" && path == "/api/session/attach":
			return 200, place
		case method == "POST" && path == "/api/session/launch":
			return 200, `{"sessionId":"ses_new","projectId":"prj_1","runtime":"hc","terminal":{"id":"t1"},"location":"hc t1","attach":null}`
		case method == "POST" && path == "/api/session/claim":
			return 200, `{"sessionId":"ses_new","directory":"/repo/root","harnessSessionId":null,"projectId":"prj_1","command":{"file":"pi","args":["--","fix the login page"],"env":{}}}`
		}
		return 404, "{}"
	})
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: hostEnvIn(dir, "http://127.0.0.1:1"), SuppressUpdateNotice: true, Pid: 1}
	cases := []struct{ place, path string }{
		{`{"projectId":"prj_1","directory":"/repo/root","place":{"type":"launch","runtime":"hc"},"running":null}`, "/api/session/launch"},
		{`{"projectId":"prj_1","directory":"/repo/root","place":{"type":"terminal","runtime":"herdr","terminal":{"id":"p1"}},"running":null}`, "/api/session/claim"},
	}
	for _, c := range cases {
		place = c.place
		if _, err := runDefaultWith(userClient(socket), samplePing(""), entryArgs{Agent: new("general"), Prompt: new("fix the login page")}, newScriptedUI(true, ""), ctx); err != nil {
			t.Fatalf("%s: %v", c.path, err)
		}
		if prompt, _ := parsedBody(t, bodies[c.path]).Get("prompt"); prompt != "fix the login page" {
			t.Fatalf("%s prompt %v", c.path, sock.JSON(prompt))
		}
		if _, ok := parsedBody(t, bodies["/api/session/attach"]).Get("prompt"); ok {
			t.Fatal("attach carries the prompt")
		}
	}
	if _, err := runDefaultWith(userClient(socket), samplePing(""), entryArgs{Agent: new("general")}, newScriptedUI(true, ""), ctx); err != nil {
		t.Fatal(err)
	}
	if _, ok := parsedBody(t, bodies["/api/session/claim"]).Get("prompt"); ok {
		t.Fatal("a start without -- carries a prompt")
	}
}

func TestBareVibestRefusesAnAgentsPromptBeforeTheServer(t *testing.T) {
	env := isolatedEnv(t, "VIBEST_SESSION_ID=ses_caller")
	got := invocation{bin: vibestBin, args: []string{"--", "-"}, env: env, stdin: []byte("fix the login page")}.run(t)
	if got.Code != 1 || !strings.HasPrefix(got.Stderr, "Forbidden: bare vibest takes a prompt only from the user") || !strings.Contains(got.Stderr, "vibest run") || got.Stdout != "" {
		t.Fatalf("%+v", got)
	}
	if _, err := os.Stat(filepath.Join(env[2][len("VIBEST_HOME="):], "vibest.sock")); err == nil {
		t.Fatal("vibestd was started")
	}
}

func TestDefaultSessionLaunchFailedAsksForNoRuntime(t *testing.T) {
	dir := testkit.TempDir(t)
	doctors := 0
	socket := startScriptedServer(t, dir, func(method, path, _ string) (int, string) {
		switch {
		case method == "POST" && path == "/api/session/attach":
			return 500, `{"_tag":"SessionLaunchFailed","message":"no runtime was detected in this environment; pass --runtime"}`
		case method == "POST" && path == "/api/experimental/runtime/doctor":
			doctors++
			return 200, `{"data":[],"cursor":{}}`
		}
		return 404, "{}"
	})
	env := hostEnvIn(dir, "http://127.0.0.1:1")
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: env, SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(userClient(socket), samplePing(""), entryArgs{}, newScriptedUI(true, "1\ny\n"), ctx)
	if err == nil || !strings.Contains(err.Error(), "SessionLaunchFailed") || doctors != 0 {
		t.Fatalf("doctors %d: %v", doctors, err)
	}
}

func TestDefaultRefusalsAndBinaryExecutionWithoutCLIFallback(t *testing.T) {
	dir := testkit.TempDir(t)
	startScriptedServer(t, dir, func(method, path, _ string) (int, string) {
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
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: hostEnvIn(dir, "http://127.0.0.1:1"), SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(userClient(socket), samplePing(""), entryArgs{Session: new("work")}, newScriptedUI(true, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "--runtime-session work names a runtime's session") {
		t.Fatalf("session: %v", err)
	}
	_, err = runDefaultWith(userClient(socket), samplePing(""), entryArgs{Resume: new(" ")}, newScriptedUI(true, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "--resume needs a session id") {
		t.Fatalf("empty: %v", err)
	}
	_, err = runDefaultWith(userClient(socket), samplePing(""), entryArgs{}, newScriptedUI(false, ""), ctx)
	if err == nil || !strings.Contains(err.Error(), "taking over this herdr terminal requires an interactive TTY") {
		t.Fatalf("tty: %v", err)
	}

	bare := baseCommand(dir, vibestBin, dir).run(t)
	if bare.Code != 1 || !strings.Contains(bare.Stderr, "taking over this herdr terminal requires an interactive TTY") {
		t.Fatalf("bare: %+v", bare)
	}
}
