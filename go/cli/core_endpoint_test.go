package cli

import (
	"bufio"
	"bytes"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func decoded(t *testing.T, text string) any {
	t.Helper()
	if text == "" {
		return nil
	}
	decoder := json.NewDecoder(strings.NewReader(text))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		t.Fatalf("%v: %s", err, text)
	}
	return value
}

func sameJSON(t *testing.T, got, want string) bool {
	t.Helper()
	return reflect.DeepEqual(decoded(t, got), decoded(t, want))
}

type endpointCalled struct {
	out      outcome
	requests []testkit.Request
}

func callEndpoint(t *testing.T, args []string, stdin []byte, steps ...*mockStep) endpointCalled {
	t.Helper()
	h := newHarness(t, false)
	server := spawnScriptedServer(t, h.sock, steps...)
	out := h.cmd(args...).input(stdin).run(t)
	requests := server.wait(t)
	if h.sentinelRan() {
		t.Errorf("%q started a server", args)
	}
	return endpointCalled{out, requests}
}

func TestSendRoutesTheBareSelectorAndKeepsTheCallingSession(t *testing.T) {
	h := newHarness(t, false)
	server := spawnScriptedServer(t, h.sock, ok200(fullPing()), ok200(sessionAckBody))
	out := h.run(t, []string{"send", "--environment", peerEnvironmentID, "ses_0123", "hi"}, "VIBEST_SESSION_ID="+firstSessionID)
	requests := server.wait(t)
	if out.Code != 0 || len(requests) != 2 || requests[0].Route != "/api/server/ping" || requests[0].Headers[sock.HeaderEnvironmentID] != "" {
		t.Fatalf("%+v %+v", out, requests)
	}
	req := requests[1]
	if req.Route != "/api/session/ses_0123/send" || req.Headers[sock.HeaderEnvironmentID] != peerEnvironmentID || req.Headers[sock.HeaderSessionId] != firstSessionID || strings.Contains(req.Body, "environmentId") {
		t.Errorf("%+v", req)
	}
}

const localEnvironments = `{"environmentId":"` + localEnvironmentID + `","data":[],"cursor":{},"guests":[]}`

func TestIssueGetSendsTheFolderAndLooksUpNoProject(t *testing.T) {
	for _, id := range []string{localEnvironmentID, peerEnvironmentID} {
		got := callEndpoint(t, []string{"issue", "get", "1", "--environment", id}, nil, ok200(`{"issue":`+contractJSON(issue())+`,"sessions":[]}`))
		if got.out.Code != 0 || len(got.requests) != 1 {
			t.Fatalf("%+v", got)
		}
		get := got.requests[0]
		if get.Route != "/api/issue/1" || get.Headers[sock.HeaderEnvironmentID] != id || get.Headers[sock.HeaderDirectory] == "" || get.Headers[sock.HeaderProjectId] != "" {
			t.Errorf("%+v", get)
		}
	}
}

func TestIssueUpdateSendsEachReferenceAsAnObjectInFlagOrder(t *testing.T) {
	h := newHarness(t, false)
	server := spawnScriptedServer(t, h.sock, ok200(localEnvironments), ok200(localEnvironments), ok200(contractJSON(issue())))
	args := []string{"issue", "update", "1", "--add-session", firstSessionID, "--remove-session", secondSessionID, "--add-session=" + secondSessionID, "--remove-session=" + firstSessionID}
	out := h.run(t, args, "VIBEST_SESSION_ID="+firstSessionID)
	req := server.wait(t)[2]
	secondHere := strings.Replace(secondRef, peerEnvironmentID, localEnvironmentID, 1)
	want := `{"addSessions":[` + firstRef + `,` + secondHere + `],"removeSessions":[` + secondHere + `,` + firstRef + `],"addArtifacts":[],"removeArtifacts":[]}`
	if out.Code != 0 || req.Route != "/api/issue/1" || req.Method != "PATCH" || req.Headers[sock.HeaderEnvironmentID] != "" || !sameJSON(t, req.Body, want) {
		t.Errorf("%+v %+v", out, req)
	}
}

func TestASessionIsNamedByItsFullIDAlone(t *testing.T) {
	h := newHarness(t, false)
	for _, args := range [][]string{
		{"issue", "create", "task", "--session", firstRef},
		{"issue", "update", "1", "--add-session", firstRef},
		{"issue", "update", "1", "--remove-session", "ses_0123"},
		{"session", "link", firstRef, secondRef},
		{"session", "unlink", firstSessionID, "--to", secondRef},
		{"run", "--from", peerEnvironmentID + "/" + secondSessionID, "task"},
		{"run", "--to", firstRef, "task"},
		{"run", "--with", firstRef, "task"},
	} {
		out := h.run(t, args, "VIBEST_SESSION_ID="+firstSessionID)
		line, _, _ := strings.Cut(out.Stderr, "\n")
		if out.Code != 2 || out.Stdout != "" || !strings.HasSuffix(line, "expected a full session id alone, such as "+firstSessionID+"; vibest finds its computer") || h.sentinelRan() {
			t.Errorf("%q: %+v", args, out)
		}
	}
}

func TestASessionIsLookedForHereThenOnTheConnectedComputers(t *testing.T) {
	peer := func(id string, status api.EnvironmentInfoStatus) api.EnvironmentInfo {
		return api.EnvironmentInfo{Name: "mini", EnvironmentID: id, Status: status, Target: api.EnvironmentTarget{Ssh: &api.EnvironmentTargetSsh{Destination: "mini.local"}}}
	}
	known := ok200(contractJSON(api.EnvironmentPage{EnvironmentID: localEnvironmentID, Data: []api.EnvironmentInfo{peer(otherEnvironmentID, api.EnvironmentInfoStatusUnreachable), peer(peerEnvironmentID, api.EnvironmentInfoStatusConnected)}, Guests: []api.EnvironmentGuest{}}))
	found := ok200(contractJSON(api.SessionResult{Session: session("ses_1")}))
	missing := reply("404 Not Found", `{"_tag":"SessionNotFound","sessionId":"ses_1"}`)
	linked := callEndpoint(t, []string{"session", "link", firstSessionID, secondSessionID}, nil, known, found, missing, found, ok200(contractJSON(edges())))
	if linked.out.Code != 0 || linked.out.Stdout != contractJSON(edges())+"\n" || len(linked.requests) != 5 {
		t.Fatalf("%+v", linked)
	}
	for i, want := range []struct{ session, environment string }{{firstSessionID, ""}, {secondSessionID, ""}, {secondSessionID, peerEnvironmentID}} {
		if got := linked.requests[i+1]; got.Route != "/api/session/"+want.session || got.Headers[sock.HeaderEnvironmentID] != want.environment {
			t.Errorf("lookup %d: %+v", i, got)
		}
	}
	if want := `{"spec":{"type":"mutual","sessions":[` + firstRef + `,` + secondRef + `]}}`; !sameJSON(t, linked.requests[4].Body, want) {
		t.Errorf("body %s", linked.requests[4].Body)
	}
	nowhere := callEndpoint(t, []string{"session", "link", firstSessionID, secondSessionID}, nil, known, missing, missing)
	if nowhere.out.Code != 1 || nowhere.out.Stderr != "SessionNotFound: No session "+firstSessionID+" here or on a connected computer\nNext: Run vibest ls --stopped and use a listed session id.\n" || len(nowhere.requests) != 3 {
		t.Errorf("%+v", nowhere)
	}
}

func TestReadPrintsTheTerminalTextAndNotesWhereItIs(t *testing.T) {
	called := callEndpoint(t, []string{"read", "ses_9", "-n", "40"}, nil, ok200(`{"text":"line one","terminal":{"runtime":"herdr","target":{"pane":"p1"}},"view":"hidden"}`))
	if called.requests[0].Route != "/api/session/ses_9/read?lines=40" || called.out.Stdout != "line one\n" || called.out.Stderr != "terminal here: p1\nnot shown here: hidden\n" {
		t.Errorf("%+v %s", called.out, called.requests[0].Route)
	}
}

func TestSendReadsStdinAndRefusesAnEmptyMessage(t *testing.T) {
	sent := callEndpoint(t, []string{"send", "ses_1", "-"}, []byte("from stdin"), ok200(pingReply(true)), ok200(`{"sessionId":"ses_1"}`))
	if sent.out.Code != 0 {
		t.Fatalf("%+v", sent.out)
	}
	body := decoded(t, sent.requests[1].Body).(map[string]any)
	if body["text"] != "from stdin" || !isUUIDv4(body["requestId"].(string)) || sent.out.Stdout != "{\"sessionId\":\"ses_1\"}\n" {
		t.Errorf("%v %+v", body, sent.out)
	}
	h := newHarness(t, false)
	out := h.run(t, []string{"send", "ses_1", "   "})
	if out.Code != 1 || out.Stderr != "InvalidInput: the text is empty\nNext: Give the text; nothing was sent.\n" {
		t.Errorf("%+v", out)
	}
}

func TestWorkflowSubmitPassesAnEmptyOutputOn(t *testing.T) {
	for _, output := range []string{"", "-"} {
		sent := callEndpoint(t, []string{"workflow", "submit", output}, []byte(""), reply("204 No Content", ""))
		if sent.out.Code != 0 || len(sent.requests) != 1 || sent.requests[0].Body != `{"output":""}` {
			t.Errorf("%q: %+v", output, sent)
		}
	}
}

const (
	protocolRejected     = `{"_tag":"ProtocolRejected","protocol":999,"version":"9.0.0","message":"mismatch","action":"Upgrade it.","method":"session.send","callerProtocol":"20"}`
	protocolRejectedText = "ProtocolRejected: mismatch\nNext: Upgrade it.\n"
)

func TestServerErrorsAndProtocolMismatchesReachStderr(t *testing.T) {
	missing := callEndpoint(t, []string{"result", "ses_x"}, nil, reply("404 Not Found", `{"_tag":"SessionNotFound","sessionId":"ses_x"}`))
	if missing.out.Code != 1 || !strings.HasPrefix(missing.out.Stderr, "SessionNotFound") {
		t.Errorf("%+v", missing.out)
	}
	newer := callEndpoint(t, []string{"send", "ses_1", "hi"}, nil, ok200(`{"protocol":999,"version":"9.0.0"}`), reply("409 Conflict", protocolRejected))
	if newer.out.Code != 1 || newer.out.Stderr != protocolRejectedText {
		t.Errorf("%+v", newer.out)
	}
}

func canonical(t *testing.T, path string) string {
	t.Helper()
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		t.Fatal(err)
	}
	return real
}

func TestLsFromAgentSessionSendsFullSessionHeaders(t *testing.T) {
	h := newHarness(t, false)
	server := spawnOneShotServer(t, h.sock, "200 OK", `{"data":[],"cursor":{},"environments":[]}`)
	out := h.run(t, []string{"ls"}, "VIBEST_SESSION_ID=ses_caller", "VIBEST_PROCESS_ID=7")
	req := server.one(t)
	if out.Code != 0 || h.sentinelRan() || out.Stdout != "{\"data\":[],\"cursor\":{},\"environments\":[]}\n" {
		t.Errorf("%+v", out)
	}
	for name, want := range map[string]string{"vibest-session-id": "ses_caller;process=7", "vibest-project-id": "", "vibest-harness": ""} {
		if req.Headers[name] != want {
			t.Errorf("%s: %q", name, req.Headers[name])
		}
	}
	if _, ok := req.Headers["vibest-directory"]; !ok {
		t.Error("missing vibest-directory")
	}
}

func TestReadHandlesQueryParamsAndStderrTerminalAndViewNotices(t *testing.T) {
	h := newHarness(t, false)
	out, req := h.mockOne(t, []string{"read", "ses_9", "-n", "40"}, "200 OK", `{"text":"line 1\nline 2","terminal":{"runtime":"herdr","target":{"workspace":"ws1","pane":"%9"}},"view":"open herdr"}`)
	if out.Code != 0 || req.Route != "/api/session/ses_9/read?lines=40" || out.Stdout != "line 1\nline 2\n" || out.Stderr != "terminal here: pane=%9 workspace=ws1\nnot shown here: open herdr\n" {
		t.Errorf("%+v %s", out, req.Route)
	}
	out, req = h.mockOne(t, []string{"read", "ses_9", "--environment", peerEnvironmentID}, "200 OK", `{"text":"remote ok","terminal":{"runtime":"hc","environmentId":"`+peerEnvironmentID+`","target":{"pane":"p1"}}}`)
	if out.Code != 0 || h.sentinelRan() || req.Route != "/api/session/ses_9/read" || req.Headers[sock.HeaderEnvironmentID] != peerEnvironmentID || out.Stdout != "remote ok\n" || out.Stderr != "" {
		t.Errorf("%+v %s", out, req.Route)
	}
}

func TestFailedAutostartReportsServerUnavailable(t *testing.T) {
	h := newHarness(t, false)
	failing := filepath.Join(h.dir, "failing-server")
	testkit.WriteExecutable(t, failing, "#!/bin/sh\necho 'MigrationFailed: schema mismatch' >&2\nexit 1\n")
	cli := baseCommand(h.dir, installedWith(t, failing), h.dir, "ls").run(t)
	if cli.Code != 1 || cli.Stdout != "" || cli.Stderr != "ServerUnavailable: MigrationFailed: schema mismatch\n" {
		t.Errorf("%+v", cli)
	}
}

func TestAProtocolRefusalIsPrintedAsVibestdWroteIt(t *testing.T) {
	h := newHarness(t, true)
	out, _ := h.mockOne(t, []string{"ls", "-a"}, "409 Conflict", protocolRejected)
	if out.Code != 1 || out.Stdout != "" || out.Stderr != protocolRejectedText {
		t.Errorf("%+v", out)
	}
}

func TestReadHelpAndUsageErrorsRenderNativelyWithoutTouchingSocket(t *testing.T) {
	h := newHarness(t, true)
	for _, args := range [][]string{{"ls", "--help"}, {"ls", "-h"}, {"result", "--help"}, {"read", "--help"}, {"project", "ls", "-h"}} {
		out := h.run(t, args)
		if out.Code != 0 || !strings.Contains(out.Stdout, "Usage:\n  vibest") || out.Stderr != "" {
			t.Errorf("%q: %+v", args, out)
		}
	}
	for _, args := range [][]string{{"ls", "--bogus"}, {"result", "-m", "mini", "ses_1"}, {"result"}, {"read", "ses_1", "-n", "notanint"}, {"read", "ses_1", "-n", "9007199254740992"}, {"project", "ls", "-a"}} {
		expectUsageError(t, h.run(t, args), args)
	}
}

func expectUsageError(t *testing.T, out outcome, args []string) {
	t.Helper()
	if out.Code != 2 || !strings.HasPrefix(out.Stderr, "Error: ") || !strings.Contains(out.Stderr, "Usage:\n  vibest") {
		t.Errorf("%q: %+v", args, out)
	}
}

func checkOK(t *testing.T, h *harness, cmd, method, route, body, resp string) string {
	t.Helper()
	out, req := h.mockOne(t, strings.Split(cmd, " "), "200 OK", resp)
	if out.Code != 0 || req.Method != method || req.Route != route || req.Body != body || h.sentinelRan() {
		t.Errorf("%s: %+v %s %s %s", cmd, out, req.Method, req.Route, req.Body)
	}
	if body != "" && req.Headers["content-type"] != "application/json" {
		t.Errorf("%s: content-type %q", cmd, req.Headers["content-type"])
	}
	return out.Stdout
}

func checkErr(t *testing.T, h *harness, args []string, status, body, want string) {
	t.Helper()
	out, _ := h.mockOne(t, args, status, body)
	if out.Code != 1 || h.sentinelRan() || out.Stdout != "" || out.Stderr != want {
		t.Errorf("%q: %+v", args, out)
	}
}

func TestResourceListsHarnessAndAgentMatchQueriesAndTransforms(t *testing.T) {
	h := newHarness(t, false)
	data := `[{"harnessId":"claude","binary":"claude","version":"2.0.1","minVersion":"2.0.0","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}},{"harnessId":"pi","binary":"pi","status":{"type":"missing","message":"pi is not on PATH"},"listing":{"type":"pending"}}]`
	afterLogin := strings.Replace(data, `{"type":"missing","message":"pi is not on PATH"}`, `{"type":"available"}`, 1)
	page := func(rows string) *mockStep { return ok200(`{"data":` + rows + `,"cursor":{}}`) }
	out, reqs := h.mockScript(t, []string{"harness", "ls", "--environment", peerEnvironmentID}, page(data), ok200(harnessRow("pi", available)), page(afterLogin))
	if out.Code != 0 || len(reqs) != 3 || reqs[1].Route != "/api/harness/pi" || reqs[2].Route != "/api/harness" || out.Stdout != `{"data":`+afterLogin+`,"cursor":{}}`+"\n" {
		t.Errorf("%+v %+v", out, reqs)
	}
	for _, req := range reqs {
		if req.Headers[sock.HeaderEnvironmentID] != peerEnvironmentID {
			t.Errorf("%+v", req)
		}
	}
	out, req := h.mockOne(t, []string{"harness", "ls"}, "200 OK", `{"data":`+afterLogin+`,"cursor":{}}`)
	if out.Code != 0 || req.Route != "/api/harness" || out.Stdout != `{"data":`+afterLogin+`,"cursor":{}}`+"\n" {
		t.Errorf("%+v %+v", out, req)
	}
	models := `{"data":[{"modelId":"m","name":"M","default":true,"provider":"p"}],"cursor":{}}`
	out, reqs = h.mockScript(t, []string{"harness", "models", "pi", "--environment", peerEnvironmentID}, ok200(pingReply(true)), ok200(models))
	if out.Code != 0 || len(reqs) != 2 || reqs[1].Route != "/api/harness/pi/model" || reqs[1].Headers[sock.HeaderEnvironmentID] != peerEnvironmentID || out.Stdout != models+"\n" {
		t.Errorf("%+v %+v", out, reqs)
	}
	agents := `{"data":[{"agentId":"general","description":"Worker","plugin":"builtin"}],"invalid":[{"source":"/bad.md","error":"invalid frontmatter","plugin":"vibest.agent-files"}],"cursor":{}}`
	if got := checkOK(t, h, "agent ls --environment="+peerEnvironmentID, "GET", "/api/agent", "", agents); got != agents+"\n" {
		t.Error(got)
	}
}

func checkContractErr(t *testing.T, h *harness, args []string, tag string) {
	t.Helper()
	status, body, want := contractError(t, tag)
	checkErr(t, h, args, status, body, want)
}

func TestMutatingCommandsFormat4xx5xxDisconnectAndProtocolMismatchNatively(t *testing.T) {
	h := newHarness(t, false)
	checkErr(t, h, []string{"issue", "create", ""}, "422 Unprocessable Entity", `{"_tag":"InvalidIssue","message":"title must not be empty"}`, "InvalidIssue: title must not be empty\n")
	checkContractErr(t, h, []string{"issue", "update", "I-99", "--status", "done"}, "IssueNotFound")
	checkContractErr(t, h, []string{"issue", "update", "iss_a", "--status", "done"}, "AmbiguousIssue")
	checkContractErr(t, h, []string{"attention", "open", "Help"}, "NotInRepository")
	checkErr(t, h, []string{"attention", "resolve", "att_1", "yes"}, "403 Forbidden", `{"_tag":"Forbidden","method":"attention.resolve","message":"user only"}`, "Forbidden: user only\n")
	checkContractErr(t, h, []string{"attention", "resolve", "att_1", "yes"}, "ServerStopping")
	checkContractErr(t, h, []string{"attention", "resolve", "att_9"}, "AttentionNotFound")
	checkContractErr(t, h, []string{"workflow", "run", "review.js"}, "InvalidWorkflow")
	checkContractErr(t, h, []string{"workflow", "stop", "wfr_9"}, "WorkflowRunNotFound")
	checkContractErr(t, h, []string{"workflow", "submit", "{}"}, "InvalidWorkflowOutput")
	checkContractErr(t, h, []string{"workflow", "submit", "{}"}, "NoOpenWorkflowStep")
	checkErr(t, h, []string{"issue", "create", "bad"}, "400 Bad Request", "plain bad request", "HttpError: HTTP 400: plain bad request\n")

	_ = os.Remove(h.sock)
	listener, err := net.Listen("unix", h.sock)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		conn, err := listener.Accept()
		if err == nil {
			_, _ = testkit.ReadHTTPRequest(bufio.NewReader(conn))
			_ = conn.Close()
		}
	}()
	dropped := h.run(t, []string{"issue", "create", "no-retry-on-reset"})
	<-done
	_ = listener.Close()
	if dropped.Code != 1 || h.sentinelRan() || dropped.Stderr == "" {
		t.Errorf("dropped: %+v", dropped)
	}

	out, _ := h.mockOne(t, []string{"issue", "create", "hello"}, "409 Conflict", protocolRejected)
	if out.Code != 1 || out.Stdout != "" || out.Stderr != protocolRejectedText || h.sentinelRan() {
		t.Errorf("%+v", out)
	}
}

func TestResourceUsageErrorsAreHandledNatively(t *testing.T) {
	h := newHarness(t, false)
	for _, cmd := range []string{"issue ls --status bogus", "issue create --bogus title", "attention ls -a", "attention resolve -a", "harness ls -m mini", "agent ls -m mini"} {
		args := strings.Split(cmd, " ")
		expectUsageError(t, h.run(t, args), args)
	}
}

func TestSendRecoversOnDropWithSameUUID(t *testing.T) {
	h := newHarness(t, false)
	out, reqs := h.mockScript(t, []string{"send", "ses_1", "hi", "--environment", peerEnvironmentID}, ok200(pingReply(true)), nil, ok200(pingReply(true)), ok200(`{"sessionId":"ses_1"}`))
	if out.Code != 0 || h.sentinelRan() || len(reqs) != 4 {
		t.Fatalf("%+v %d", out, len(reqs))
	}
	for i, route := range []string{"/api/server/ping", "/api/session/ses_1/send", "/api/server/ping", "/api/session/ses_1/send"} {
		if reqs[i].Route != route || reqs[i].Headers[sock.HeaderEnvironmentID] != []string{"", peerEnvironmentID, "", peerEnvironmentID}[i] {
			t.Errorf("%d: %+v", i, reqs[i])
		}
	}
	first := decoded(t, reqs[1].Body).(map[string]any)["requestId"].(string)
	second := decoded(t, reqs[3].Body).(map[string]any)["requestId"].(string)
	if !isUUIDv4(first) || first != second || out.Stdout != "{\"sessionId\":\"ses_1\"}\n" {
		t.Errorf("%s %s %s", first, second, out.Stdout)
	}
}

func TestSendStdinReadsMessageRejectsEmptyAndHandlesLargeAndEarlyExitFallbacks(t *testing.T) {
	h := newHarness(t, false)
	server := spawnScriptedServer(t, h.sock, ok200(pingReply(false)), ok200(`{"sessionId":"ses_1"}`))
	out := h.cmd("send", "ses_1", "-").input([]byte("line 1\nline 2\n")).run(t)
	reqs := server.wait(t)
	if out.Code != 0 || h.sentinelRan() || decoded(t, reqs[1].Body).(map[string]any)["text"] != "line 1\nline 2\n" || out.Stdout != "{\"sessionId\":\"ses_1\"}\n" {
		t.Errorf("%+v %+v", out, reqs)
	}
	empty := h.run(t, []string{"send", "ses_1", "   "})
	if empty.Code != 1 || empty.Stdout != "" || empty.Stderr != "InvalidInput: the text is empty\nNext: Give the text; nothing was sent.\n" {
		t.Errorf("%+v", empty)
	}
	_ = os.Remove(h.sock)
	server = spawnScriptedServer(t, h.sock, ok200(`{"protocol":999,"version":"9.0.0","capabilities":{"requests":true}}`), reply("409 Conflict", protocolRejected))
	mismatch := h.cmd("send", "ses_1", "-").input(bytes.Repeat([]byte("x"), 192*1024)).run(t)
	server.wait(t)
	if mismatch.Code != 1 || mismatch.Stdout != "" || mismatch.Stderr != protocolRejectedText || h.sentinelRan() {
		t.Errorf("%+v", mismatch)
	}
}

func TestMutatingErrorsAndActionDropsNeverRetryOrFallBack(t *testing.T) {
	cases := []struct {
		args       []string
		needsPing  bool
		status     string
		body, want string
	}{
		{[]string{"send", "ses_1", "hi"}, true, "404 Not Found", `{"_tag":"SessionNotFound","sessionId":"ses_1","message":"no session ses_1"}`, "SessionNotFound: no session ses_1\n"},
		{[]string{"interrupt", "ses_1"}, false, "409 Conflict", `{"_tag":"SessionBusy","sessionId":"ses_1","message":"session busy"}`, "SessionBusy: session busy\n"},
		{[]string{"stop", "ses_1"}, false, "403 Forbidden", `{"_tag":"Forbidden","method":"session.stop","message":"not started by this session"}`, "Forbidden: not started by this session\n"},
		{[]string{"archive", "ses_1"}, false, "503 Service Unavailable", `{"_tag":"RuntimeUnreachable","session":"ses_1","message":"herdr offline"}`, "RuntimeUnreachable: herdr offline\n"},
		{[]string{"archive", "ses_1"}, false, "400 Bad Request", `{"_tag":"FutureTag","code":7}`, "FutureTag\n"},
		{[]string{"send", "ses_1", "hi"}, true, "500 Internal Server Error", "plain server crash", "HttpError: HTTP 500: plain server crash\n"},
	}
	for _, c := range cases {
		h := newHarness(t, false)
		var steps []*mockStep
		if c.needsPing {
			steps = append(steps, ok200(pingReply(true)))
		}
		out, _ := h.mockScript(t, c.args, append(steps, malformed(c.status, c.body))...)
		if out.Code != 1 || h.sentinelRan() || out.Stdout != "" || out.Stderr != c.want {
			t.Errorf("%q %s: %+v", c.args, c.status, out)
		}
	}
	for _, args := range [][]string{{"interrupt", "ses_1"}, {"stop", "ses_1"}, {"archive", "ses_1"}} {
		h := newHarness(t, false)
		out, reqs := h.mockScript(t, args, nil)
		if len(reqs) != 1 || out.Code != 1 || h.sentinelRan() || out.Stdout != "" || !strings.HasPrefix(out.Stderr, "ECONNRESET:") {
			t.Errorf("drop %q: %+v", args, out)
		}
	}
}

func archiveBody(id string) string {
	return contractJSON(api.SessionArchiveResponse{
		SessionId: id,
		Processes: api.SessionArchiveResponseProcessesExited,
		Pane:      api.SessionArchiveResponsePaneClosed,
		Workspace: api.SessionArchiveResponseWorkspaceNone,
		Worktree:  api.SessionArchiveResponseWorktreeRemoved,
		Path:      "/repo/.wt/" + id,
		Branches:  []api.SessionArchiveResponseBranchesItem{},
		Reasons:   []string{},
	})
}

func TestArchiveAcceptsSeveralIDsAndContinuesPastARefusal(t *testing.T) {
	first, second := archiveBody("ses_A"), archiveBody("ses_B")
	h := newHarness(t, false)
	out, reqs := h.mockScript(t, []string{"archive", "--keep-worktree", "--yes", "--environment", peerEnvironmentID, "ses_A", "ses_B"}, ok200(first), ok200(second))
	if out.Code != 0 || h.sentinelRan() || out.Stderr != "" || out.Stdout != first+"\n"+second+"\n" || len(reqs) != 2 {
		t.Fatalf("two ids: %+v %+v", out, reqs)
	}
	for i, route := range []string{"/api/session/ses_A/archive", "/api/session/ses_B/archive"} {
		if reqs[i].Method != "POST" || reqs[i].Route != route || reqs[i].Body != `{"keepWorktree":true,"yes":true}` || reqs[i].Headers[sock.HeaderEnvironmentID] != peerEnvironmentID {
			t.Errorf("request %d: %+v", i, reqs[i])
		}
	}

	good := archiveBody("ses_good")
	status, refusedBody, wantErr := contractError(t, "SessionArchiveRefused")
	for _, c := range []struct {
		name   string
		ids    []string
		steps  []*mockStep
		routes []string
	}{
		{
			name:   "refused then good",
			ids:    []string{"ses_bad", "ses_good"},
			steps:  []*mockStep{reply(status, refusedBody), ok200(good)},
			routes: []string{"/api/session/ses_bad/archive", "/api/session/ses_good/archive"},
		},
		{
			name:   "good then refused",
			ids:    []string{"ses_good", "ses_bad"},
			steps:  []*mockStep{ok200(good), reply(status, refusedBody)},
			routes: []string{"/api/session/ses_good/archive", "/api/session/ses_bad/archive"},
		},
	} {
		out, reqs := h.mockScript(t, append([]string{"archive"}, c.ids...), c.steps...)
		if out.Code != 1 || h.sentinelRan() || out.Stdout != good+"\n" || out.Stderr != wantErr || len(reqs) != 2 {
			t.Errorf("%s: %+v %+v", c.name, out, reqs)
			continue
		}
		for i, route := range c.routes {
			if reqs[i].Method != "POST" || reqs[i].Route != route || reqs[i].Body != `{"keepWorktree":false,"yes":false}` {
				t.Errorf("%s request %d: %+v", c.name, i, reqs[i])
			}
		}
	}
}

func TestProtocolMismatchAndInvalidFlagsAreHandledNativelyBeforeMutation(t *testing.T) {
	h := newHarness(t, false)
	for _, args := range [][]string{{"send", "ses_1"}, {"send", "ses_1", "--file", "a.txt", "hello"}, {"stop", "--unknown", "ses_1"}} {
		expectUsageError(t, h.run(t, args), args)
	}
	for _, c := range []struct {
		args  []string
		steps []*mockStep
	}{
		{[]string{"stop", "ses_1"}, []*mockStep{reply("409 Conflict", protocolRejected)}},
		{[]string{"send", "ses_1", "hello"}, []*mockStep{ok200(`{"protocol":999,"version":"9.0.0","capabilities":{"requests":true}}`), reply("409 Conflict", protocolRejected)}},
	} {
		mismatch := newHarness(t, false)
		out, _ := mismatch.mockScript(t, c.args, c.steps...)
		if out.Code != 1 || out.Stdout != "" || out.Stderr != protocolRejectedText || mismatch.sentinelRan() {
			t.Errorf("%q: %+v", c.args, out)
		}
	}
}
