package cli

import (
	"bufio"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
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

func TestServerStartAndRestartEnforceUserOnlyAndHandleRunningAndStoppedStates(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)

	for _, command := range []string{"start", "restart"} {
		out := h.run(t, []string{"server", command}, "VIBEST_SESSION_ID=ses_agent")
		if out.Code != 1 || h.sentinelRan() || !strings.Contains(out.Stderr, "Forbidden: an agent may not run vibest server "+command) {
			t.Fatalf("agent %s: %+v", command, out)
		}
	}

	stopped := h.run(t, []string{"server", "restart"})
	if stopped.Code != 1 || h.sentinelRan() || !strings.Contains(stopped.Stderr, "ReplaceFailed: no vibestd answers on") {
		t.Fatalf("restart when stopped: %+v", stopped)
	}

	router := spawnLifecycleRouter(t, h.sock, func(_, _ string) (string, string) { return "404 Not Found", "{}" })
	older := h.run(t, []string{"server", "restart"})
	router.stop()
	_ = os.Remove(h.sock)
	sentence := strings.TrimPrefix(strings.TrimSuffix(older.Stderr, "\n"), "ReplaceFailed: ")
	if older.Code != 1 || !strings.HasPrefix(older.Stderr, "ReplaceFailed: ") || !strings.Contains(sentence, "is older than 0.0.2-beta.17") || !strings.Contains(sentence, "v0.0.2-beta.17/install.sh | sh -s -- --beta") {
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
	if upgradeOlder.Code != 1 || upgradeOlder.Stderr != sentence+"\n" || strings.Contains(upgradeOlder.Stdout, "vibestd replaced") || strings.Contains(upgradeOlder.Stdout, "up to date") {
		t.Fatalf("upgrade over a vibestd before the update floor: %+v", upgradeOlder)
	}

	ping := `{"protocol":` + sock.Protocol + `,"version":"` + testVersion(t) + `","pid":4242,"instance":"inst_ok"}`
	out, request := h.mockOne(t, []string{"server", "start"}, "200 OK", ping)
	if out.Code != 0 || h.sentinelRan() || request.Route != "/api/server/ping" || out.Stdout != "vibestd is running on "+h.sock+"\n" {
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
	if out.Code != 1 || !strings.Contains(out.Stderr, "replacing vibestd needs a yes on a terminal, or --yes; nothing was stopped") || !strings.Contains(out.Stdout, "running: /old/bin/vibest") {
		t.Fatalf("non-tty restart: %+v", out)
	}

	refused := h.run(t, []string{"server", "restart", "--yes"})
	if refused.Code != 1 || refused.Stderr != "ReplaceFailed: an execution is still finishing\n" {
		t.Fatalf("non-tty restart --yes: %+v", refused)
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
	want = `{"status":"running","pid":77,"instance":"inst_1","command":null,"startedAt":null,"version":"1.2.3","sameVersion":false,"protocol":null,"machineKind":null,"update":null,"socket":"` + h.sock + `","log":"` + log + `","recordedPid":null}` + "\n"
	if out.Code != 0 || out.Stdout != want {
		t.Fatalf("running: %+v", out)
	}
}

func TestServerStopSendsStopAndWaitsUntilTheInstanceIsGone(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	notRunning := h.run(t, []string{"server", "stop"})
	if notRunning.Code != 0 || notRunning.Stdout != "vibestd is not running on "+h.sock+"\n" {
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
	if out.Code != 0 || out.Stdout != "vibestd stopped on "+h.sock+"\n" || stopBody != "sent" {
		t.Fatalf("stop: %+v", out)
	}

	_ = os.Remove(h.sock)
	refused, _ := h.mockScript(t, []string{"server", "stop"},
		ok200(`{"protocol":`+sock.Protocol+`,"version":"1.0.0","pid":1,"instance":"inst_old"}`),
		reply("409 Conflict", `{"_tag":"ServerStopping","method":"server.stop"}`))
	if refused.Code != 1 || !strings.HasPrefix(refused.Stderr, "StopFailed: vibestd not stopped: ") {
		t.Fatalf("refused: %+v", refused)
	}
}
