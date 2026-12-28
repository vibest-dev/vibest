package cli

import (
	"bufio"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

type lifecycleRouter struct {
	listener net.Listener
	wg       sync.WaitGroup
}

func spawnLifecycleRouter(t testing.TB, socket string, handle func(method, route string) (string, string)) *lifecycleRouter {
	t.Helper()
	return listenLifecycle(t, socket, func(method, route, _ string) (string, string) {
		return handle(method, route)
	})
}

func listenLifecycle(t testing.TB, socket string, handle func(method, route, body string) (string, string)) *lifecycleRouter {
	t.Helper()
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatalf("bind router socket: %v", err)
	}
	router := &lifecycleRouter{listener: listener}
	router.wg.Add(1)
	go func() {
		defer router.wg.Done()
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
			status, body := handle(request.Method, request.Route, request.Body)
			_ = testkit.WriteJSONResponse(conn, status, body)
			_ = conn.Close()
		}
	}()
	t.Cleanup(router.stop)
	return router
}

func (r *lifecycleRouter) stop() {
	_ = r.listener.Close()
	r.wg.Wait()
}

func testVersion(t testing.TB) string {
	t.Helper()
	version, err := packageVersion()
	if err != nil {
		t.Fatal(err)
	}
	return version
}

func TestStopReplyTimeoutReportsNoReplyMessageWithoutRace(t *testing.T) {
	note, failed := classifyStopReply(&api.ApiError{Kind: api.ErrTimeout, Detail: "request timed out"}, stopReplyTimeout)
	if failed != nil || note != "No reply to Stop within 55s; watching vibestd instead." {
		t.Fatalf("got %q %v", note, failed)
	}

	socket := filepath.Join(testkit.TempDir(t), "stalled.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		time.Sleep(250 * time.Millisecond)
		_ = conn.Close()
	}()
	note, failed = sendStopRequest(api.Unix(socket), "inst_stalled", 50*time.Millisecond)
	<-done
	_ = listener.Close()
	if failed != nil || note != "No reply to Stop within 50ms; watching vibestd instead." {
		t.Fatalf("got %q %v", note, failed)
	}
}

func TestServerPlanAndYesNoParserMatchTypescript(t *testing.T) {
	target := []string{"/v/2/bin/vibest"}
	protocol, pid := api.Float(sock.ProtocolNumber()), api.Float(1234)
	ping := api.PingResult{Protocol: &protocol, Version: "1.0.0", Pid: &pid, Instance: new("inst_1"), Command: []string{"/v/1/bin/vibest"}}

	if got := serverPlan(nil, "2.0.0", target); got != planNone {
		t.Fatalf("no ping: %v", got)
	}
	if got := serverPlan(&ping, "2.0.0", target); got != planReplace {
		t.Fatalf("old version: %v", got)
	}
	ping.Version = "2.0.0"
	if got := serverPlan(&ping, "2.0.0", target); got != planReplace {
		t.Fatalf("other command: %v", got)
	}
	ping.Command = target
	if got := serverPlan(&ping, "2.0.0", target); got != planKeep {
		t.Fatalf("same server: %v", got)
	}

	answers := []struct {
		line       string
		answered   bool
		defaultYes bool
		want       bool
	}{
		{"", false, true, false},
		{"", false, false, false},
		{"", true, true, true},
		{"", true, false, false},
		{" y ", true, false, true},
		{"YES", true, false, true},
		{"n", true, true, false},
	}
	for _, answer := range answers {
		if got := parseConfirmAnswer(answer.line, answer.answered, answer.defaultYes); got != answer.want {
			t.Fatalf("%+v: got %v", answer, got)
		}
	}
}

func TestServerStartAndRestartHandleRunningAndStoppedStates(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)

	stopped := h.run(t, []string{"server", "restart"})
	if stopped.Code != 1 || h.sentinelRan() || !strings.Contains(stopped.Stderr, "ReplaceFailed: No vibestd answers on") {
		t.Fatalf("restart when stopped: %+v", stopped)
	}

	router := spawnLifecycleRouter(t, h.sock, func(_, _ string) (string, string) { return "404 Not Found", "{}" })
	older := h.run(t, []string{"server", "restart"})
	router.stop()
	_ = os.Remove(h.sock)
	sentence := strings.TrimPrefix(strings.TrimSuffix(older.Stderr, "\n"), "ReplaceFailed: ")
	if older.Code != 1 || !strings.HasPrefix(older.Stderr, "ReplaceFailed: ") || !strings.Contains(sentence, "is older than 0.0.2-beta.17") || !strings.Contains(sentence, `npm i -g @vibest/cli@0.0.2-beta.17 && "$(npm prefix -g)/bin/vibest" server restart && "$(npm prefix -g)/bin/vibest" upgrade`) {
		t.Fatalf("restart over a vibestd before the update floor: %+v", older)
	}

	router = spawnLifecycleRouter(t, h.sock, func(_, _ string) (string, string) { return "404 Not Found", "{}" })
	stopOlder := h.run(t, []string{"server", "stop"})
	router.stop()
	_ = os.Remove(h.sock)
	if stopOlder.Code != 1 || stopOlder.Stderr != sentence+"\n" {
		t.Fatalf("stop over a vibestd before the update floor: %+v", stopOlder)
	}

	router = spawnLifecycleRouter(t, h.sock, func(_, _ string) (string, string) { return "404 Not Found", "{}" })
	upgradeOlder := h.run(t, []string{"upgrade"}, "PATH=/usr/bin:/bin")
	router.stop()
	_ = os.Remove(h.sock)
	if upgradeOlder.Code != 1 || upgradeOlder.Stderr != sentence+"\n" || strings.Contains(upgradeOlder.Stdout, "Replaced vibestd") || strings.Contains(upgradeOlder.Stdout, "up to date") {
		t.Fatalf("upgrade over a vibestd before the update floor: %+v", upgradeOlder)
	}

	ping := `{"protocol":` + sock.Protocol + `,"version":"` + testVersion(t) + `","pid":4242,"instance":"inst_ok"}`
	out, request := h.mockOne(t, []string{"server", "start"}, "200 OK", ping)
	if out.Code != 0 || h.sentinelRan() || request.Route != "/api/server/ping" || out.Stdout != "Running vibestd on "+h.sock+"\n" {
		t.Fatalf("start when running: %+v %+v", out, request)
	}
}

func TestServerRestartChecksInteractiveTerminalBeforeStopping(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	testkit.WriteExecutable(t, h.stub, "#!/bin/sh\nexit 0\n")
	ping := `{"protocol":` + sock.Protocol + `,"version":"` + testVersion(t) + `","pid":5555,"instance":"inst_1","command":["/old/bin/vibest"]}`
	spawnLifecycleRouter(t, h.sock, func(method, route string) (string, string) {
		switch {
		case route == "/api/server/ping":
			return "200 OK", ping
		case method == "POST" && route == "/api/server/stop":
			return "409 Conflict", `{"_tag":"ServerBusy","method":"server.stop","message":"an execution is still finishing"}`
		}
		return "500 Internal Server Error", `{"message":"unexpected"}`
	})

	out := h.run(t, []string{"server", "restart"})
	if out.Code != 1 || !strings.Contains(out.Stderr, "Replacing vibestd needs a yes on a terminal, or --yes; nothing was stopped") || !strings.Contains(out.Stdout, "Running: /old/bin/vibest") {
		t.Fatalf("non-tty restart: %+v", out)
	}

	refused := h.run(t, []string{"server", "restart", "--yes"})
	if refused.Code != 1 || refused.Stderr != "ReplaceFailed: The old vibestd did not stop: an execution is still finishing\n" {
		t.Fatalf("non-tty restart --yes: %+v", refused)
	}
}

func TestReplacingVibestdHoldsTheReplaceLockUntilTheNewOneAnswers(t *testing.T) {
	version := testVersion(t)
	for _, args := range [][]string{{"server", "restart", "--yes"}, {"upgrade", "--yes"}} {
		t.Run(strings.Join(args, " "), func(t *testing.T) {
			h := harnessWithHomeAndWorkdir(t)
			command, err := filepath.EvalSymlinks(h.bin)
			if err != nil {
				t.Fatal(err)
			}
			held := func() bool {
				lock, err := os.Open(replaceLockPath(h.home))
				if err != nil {
					return false
				}
				defer lock.Close()
				return flockRetry(lock, syscall.LOCK_SH|syscall.LOCK_NB) == syscall.EWOULDBLOCK
			}
			var stopped, heldAtStop, heldAtFirstAnswer atomic.Bool
			var first sync.Once
			spawnLifecycleRouter(t, h.sock, func(method, route string) (string, string) {
				switch {
				case route == "/api/server/ping" && stopped.Load():
					first.Do(func() { heldAtFirstAnswer.Store(held()) })
					return "200 OK", `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":2002,"instance":"inst_new","command":[` + sock.JSON(command) + `]}`
				case route == "/api/server/ping":
					return "200 OK", `{"protocol":19,"version":"0.0.0","pid":1001,"instance":"inst_old","command":["/old/bin/vibest"]}`
				case method == "POST" && route == "/api/server/stop":
					heldAtStop.Store(held())
					stopped.Store(true)
					return "200 OK", `{"instance":"inst_old"}`
				case route == "/api/experimental/agent/outdated?current=true":
					return "200 OK", `{"data":[],"cursor":{}}`
				}
				return "404 Not Found", "{}"
			})

			out := h.run(t, args, "PATH=/usr/bin:/bin")
			if out.Code != 0 || !heldAtStop.Load() || !heldAtFirstAnswer.Load() || held() {
				t.Fatalf("%+v held at stop %t, at the first answer %t, afterwards %t", out, heldAtStop.Load(), heldAtFirstAnswer.Load(), held())
			}
		})
	}
}

func TestACommandWaitsForTheVibestdAnUpgradeStarts(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	lock, err := os.Create(replaceLockPath(h.home))
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	if err := flockRetry(lock, syscall.LOCK_EX); err != nil {
		t.Fatal(err)
	}
	var pings atomic.Int32
	spawnLifecycleRouter(t, h.sock, func(_, route string) (string, string) {
		switch {
		case route == "/api/server/ping" && pings.Add(1) <= 3:
			return "503 Service Unavailable", "{}"
		case route == "/api/server/ping":
			return "200 OK", fullPing()
		}
		return "200 OK", `{"data":[]}`
	})

	out := h.run(t, []string{"environment", "ls"})
	if out.Code != 0 || h.sentinelRan() || out.Stderr != "" || out.Stdout != "{\"data\":[]}\n" {
		t.Fatalf("%+v started its own vibestd: %t", out, h.sentinelRan())
	}
}

func TestACommandStartsVibestdWhileAnUpgradeDownloads(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	lock, _, err := takeUpgradeLock(h.home, newProgressLine())
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()

	out := h.run(t, []string{"connect"})
	if out.Code != 1 || !h.sentinelRan() {
		t.Fatalf("%+v started vibestd: %t", out, h.sentinelRan())
	}
}

func TestServerRestartRestartsEveryAgentThatCanBe(t *testing.T) {
	const running = "/api/experimental/agent/outdated?current=true"
	const old = `{"sessionId":"ses_old","agent":"general","harness":"pi","integration":"0.0.0","working":false,"blocked":null}`
	const current = `{"sessionId":"ses_current","agent":"general","harness":"pi","integration":"0.0.1","working":true,"blocked":null}`
	const blocked = `{"sessionId":"ses_blocked","agent":"general","harness":"pi","integration":"0.0.1","working":false,"blocked":"its conversation id is not known, so a restart would start a new conversation"}`

	cases := []struct {
		name     string
		flags    []string
		agents   map[string]string
		restarts []string
		says     string
	}{
		{"every agent", nil, map[string]string{running: old + "," + current + "," + blocked}, []string{"ses_old", "ses_current"}, "1 agent cannot restart in place (pi).\nRestarting 2 agents once this command exits.\n"},
		{"no agent", nil, map[string]string{running: ""}, nil, "No agent is running.\n"},
		{"--agents beside --yes", []string{"--agents"}, map[string]string{running: old}, []string{"ses_old"}, "Restarting 1 agent once this command exits.\n"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := harnessWithHomeAndWorkdir(t)
			command, err := filepath.EvalSymlinks(h.bin)
			if err != nil {
				t.Fatal(err)
			}
			var mu sync.Mutex
			stopped := false
			var restarted []string
			router := listenLifecycle(t, h.sock, func(method, route, body string) (string, string) {
				mu.Lock()
				defer mu.Unlock()
				instance := "inst_old"
				if stopped {
					instance = "inst_new"
				}
				if agents, ok := c.agents[route]; ok && method == "GET" {
					return "200 OK", `{"data":[` + agents + `],"cursor":{}}`
				}
				switch method + " " + route {
				case "GET /api/server/ping":
					return "200 OK", `{"protocol":` + sock.Protocol + `,"version":"` + testVersion(t) + `","pid":1,"instance":"` + instance + `","command":[` + sock.JSON(command) + `]}`
				case "POST /api/server/stop":
					stopped = true
					return "200 OK", `{"instance":"inst_old"}`
				case "POST /api/experimental/agent/restart":
					var sent api.ExperimentalAgentRestartRequest
					if err := json.Unmarshal([]byte(body), &sent); err != nil || sent.AfterPid == nil {
						t.Errorf("restart body %q: %v", body, err)
					}
					restarted = sent.SessionIds
					return "204 No Content", ""
				}
				return "404 Not Found", "{}"
			})

			out := h.run(t, append([]string{"server", "restart", "--yes"}, c.flags...))
			router.stop()
			if out.Code != 0 || out.Stderr != "" || !strings.HasSuffix(out.Stdout, c.says) || !slices.Equal(restarted, c.restarts) {
				t.Fatalf("%+v restarted %v", out, restarted)
			}
		})
	}
}

func TestRestartQuestionSaysWhatHappens(t *testing.T) {
	for _, c := range []struct {
		working, idle int
		question      string
	}{
		{2, 1, "Restart 3 agents? 2 working are interrupted and continue; 1 idle reopens."},
		{1, 0, "Restart 1 agent? 1 working is interrupted and continues."},
		{0, 2, "Restart 2 agents? 2 idle reopen."},
	} {
		if question := restartQuestion(c.working, c.idle); question != c.question {
			t.Fatalf("got %q, want %q", question, c.question)
		}
	}
}

func TestServerRestartAgentsActsAsTheAgentSessionThatRunsIt(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	command, err := filepath.EvalSymlinks(h.bin)
	if err != nil {
		t.Fatal(err)
	}
	ping := func(instance string) *mockStep {
		return ok200(`{"protocol":` + sock.Protocol + `,"version":"` + testVersion(t) + `","pid":1,"instance":"` + instance + `","command":[` + sock.JSON(command) + `]}`)
	}
	server := spawnScriptedServer(t, h.sock,
		ping("inst_old"), ping("inst_old"), ok200(`{"instance":"inst_old"}`),
		ping("inst_new"), ping("inst_new"), ping("inst_new"),
		ok200(`{"data":[{"sessionId":"ses_a","agent":"general","harness":"pi","integration":"0.0.1","working":false,"blocked":null}],"cursor":{}}`),
		reply("204 No Content", ""))
	out := h.run(t, []string{"server", "restart", "--agents", "--yes"}, "VIBEST_SESSION_ID="+firstSessionID)
	requests := server.wait(t)
	if out.Code != 0 || len(requests) != 8 {
		t.Fatalf("%+v %+v", out, requests)
	}
	for _, request := range requests[6:] {
		if request.Headers[sock.HeaderSessionId] != firstSessionID {
			t.Fatalf("%s sent session %q", request.Line, request.Headers[sock.HeaderSessionId])
		}
	}
}

func TestServerStatusReportsRunningAndStoppedVibestd(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	log := filepath.Join(h.home, "vibestd.log")

	stopped := h.run(t, []string{"server", "status"})
	want := `{"status":"stopped","socket":"` + h.sock + `","log":"` + log + `"}` + "\n"
	if stopped.Code != 0 || stopped.Stdout != want || stopped.Stderr != "" {
		t.Fatalf("stopped: %+v", stopped)
	}

	out, _ := h.mockOne(t, []string{"server", "status"}, "200 OK", `{"version":"1.2.3","pid":77,"instance":"inst_1"}`)
	want = `{"status":"running","pid":77,"instance":"inst_1","command":null,"startedAt":null,"version":"1.2.3","sameVersion":false,"protocol":null,"kind":null,"update":null,"socket":"` + h.sock + `","log":"` + log + `","recordedPid":null}` + "\n"
	if out.Code != 0 || out.Stdout != want {
		t.Fatalf("running: %+v", out)
	}
}

func TestServerStopSendsStopAndWaitsUntilTheInstanceIsGone(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	notRunning := h.run(t, []string{"server", "stop"})
	if notRunning.Code != 0 || notRunning.Stdout != "No vibestd is running on "+h.sock+"\n" {
		t.Fatalf("not running: %+v", notRunning)
	}

	var mu sync.Mutex
	stopped := false
	var stopBody string
	router := spawnLifecycleRouter(t, h.sock, func(method, route string) (string, string) {
		mu.Lock()
		defer mu.Unlock()
		switch {
		case route == "/api/server/ping" && stopped:
			return "200 OK", `{"protocol":` + sock.Protocol + `,"version":"1.0.0","pid":2,"instance":"inst_new"}`
		case route == "/api/server/ping":
			return "200 OK", `{"protocol":` + sock.Protocol + `,"version":"1.0.0","pid":1,"instance":"inst_old"}`
		case method == "POST" && route == "/api/server/stop":
			stopped, stopBody = true, "sent"
			return "200 OK", `{"instance":"inst_old"}`
		}
		return "404 Not Found", "{}"
	})
	out := h.run(t, []string{"server", "stop"})
	router.stop()
	if out.Code != 0 || out.Stdout != "Stopped vibestd on "+h.sock+"\n" || stopBody != "sent" {
		t.Fatalf("stop: %+v", out)
	}

	_ = os.Remove(h.sock)
	refused, _ := h.mockScript(t, []string{"server", "stop"},
		ok200(`{"protocol":`+sock.Protocol+`,"version":"1.0.0","pid":1,"instance":"inst_old"}`),
		reply("409 Conflict", `{"_tag":"ServerStopping","method":"server.stop"}`))
	if refused.Code != 1 || !strings.HasPrefix(refused.Stderr, "StopFailed: Did not stop vibestd: ") {
		t.Fatalf("refused: %+v", refused)
	}
}
