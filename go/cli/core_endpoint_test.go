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

	"github.com/vibest-dev/vibest/go/internal/testkit"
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

func TestGeneratedCommandsSendTheRequestTheirFlagsDescribe(t *testing.T) {
	cases := []struct {
		args   []string
		method string
		route  string
		body   string
	}{
		{[]string{"ls"}, "GET", "/api/session?stopped=false", ""},
		{[]string{"ls", "-a"}, "GET", "/api/session?stopped=false&all=true", ""},
		{[]string{"ls", "--stopped"}, "GET", "/api/session?stopped=true", ""},
		{[]string{"ls", "--issue", "I-2"}, "GET", "/api/session?stopped=false&issue=I-2", ""},
		{[]string{"result", "ses_a"}, "GET", "/api/session/ses_a", ""},
		{[]string{"interrupt", "ses_1"}, "POST", "/api/session/ses_1/interrupt", ""},
		{[]string{"archive", "--keep-worktree", "ses_3"}, "POST", "/api/session/ses_3/archive", `{"keepWorktree":true}`},
		{[]string{"handoff", "ses_4", "--harness", "pi"}, "POST", "/api/session/ses_4/handoff", `{"harness":"pi"}`},
		{[]string{"issue", "create", "Ship login", "--status", "backlog", "--session", "ses_1"}, "POST", "/api/issue", `{"title":"Ship login","status":"backlog","sessions":["ses_1"],"artifacts":[]}`},
		{[]string{"issue", "update", "I-1", "--add-artifact", "artifacts/plan.md"}, "PATCH", "/api/issue/I-1", `{"addSessions":[],"removeSessions":[],"addArtifacts":["artifacts/plan.md"],"removeArtifacts":[]}`},
		{[]string{"issue", "ls", "--status", "todo"}, "GET", "/api/issue?status=todo", ""},
		{[]string{"attention", "resolve", "--all"}, "POST", "/api/attention/resolve", `{"all":true}`},
		{[]string{"automation", "ls", "--session", "ses_9"}, "GET", "/api/automation?sessionId=ses_9", ""},
		{[]string{"automation", "run-now", "aut_1"}, "POST", "/api/automation/aut_1/run-now", ""},
	}
	for _, c := range cases {
		preflight := c.args[0] == "automation" && c.args[1] == "run-now"
		replyBody, printed := `{"ok":true}`, `{"ok":true}`
		switch {
		case c.args[0] == "ls":
			replyBody, printed = `{"data":[],"cursor":{}}`, `{"data":[],"cursor":{}}`
		case c.args[1] == "ls":
			replyBody, printed = `{"data":[],"cursor":{}}`, `{"data":[],"cursor":{}}`
		case c.args[0] == "result":
			replyBody, printed = `{"sessionId":"ses_a"}`, `{"sessionId":"ses_a","state":"idle"}`
		case c.args[0] == "attention" && c.args[1] == "resolve":
			replyBody, printed = "[]", "[]"
		}
		steps := []*mockStep{ok200(replyBody)}
		if preflight {
			steps = []*mockStep{ok200(pingReply(true)), ok200(replyBody)}
		}
		called := callEndpoint(t, c.args, nil, steps...)
		if called.out.Code != 0 || len(called.requests) != len(steps) {
			t.Errorf("%q: %+v %d requests", c.args, called.out, len(called.requests))
			continue
		}
		if preflight && called.requests[0].Route != "/api/server/ping" {
			t.Errorf("%q: first %s", c.args, called.requests[0].Route)
		}
		request := called.requests[len(called.requests)-1]
		if request.Method != c.method || request.Route != c.route || !sameJSON(t, request.Body, c.body) {
			t.Errorf("%q: %s %s %s", c.args, request.Method, request.Route, request.Body)
		}
		if called.out.Stdout != printed+"\n" {
			t.Errorf("%q: stdout %q", c.args, called.out.Stdout)
		}
	}
}

func TestReadPrintsTheTerminalTextAndNotesWhereItIs(t *testing.T) {
	called := callEndpoint(t, []string{"read", "ses_9", "-n", "40"}, nil, ok200(`{"text":"line one","terminal":{"target":{"pane":"p1"}},"view":"hidden"}`))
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
	if body["message"] != "from stdin" || !isUUIDv4(body["request"].(string)) || sent.out.Stdout != "{\"sessionId\":\"ses_1\",\"queued\":true}\n" {
		t.Errorf("%v %+v", body, sent.out)
	}
	h := newHarness(t, false)
	out := h.run(t, []string{"send", "ses_1", "   "})
	if out.Code != 1 || out.Stderr != "EmptyInput: the message is empty\n" {
		t.Errorf("%+v", out)
	}
}

func TestServerErrorsAndProtocolMismatchesReachStderr(t *testing.T) {
	missing := callEndpoint(t, []string{"result", "ses_x"}, nil, reply("404 Not Found", `{"_tag":"SessionNotFound","sessionId":"ses_x"}`))
	if missing.out.Code != 1 || !strings.HasPrefix(missing.out.Stderr, "SessionNotFound") {
		t.Errorf("%+v", missing.out)
	}
	newer := callEndpoint(t, []string{"send", "ses_1", "hi"}, nil, ok200(`{"protocol":999,"version":"9.0.0"}`))
	if newer.out.Code != 1 || !strings.HasPrefix(newer.out.Stderr, "IncompatibleServer: ") || !strings.Contains(newer.out.Stderr, "vibest update") {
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

func TestLsDefaultAndAllFlagsAddStateAndSendCLIHeaders(t *testing.T) {
	for args, route := range map[string]string{"ls": "/api/session?stopped=false", "ls -a": "/api/session?stopped=false&all=true", "ls --all": "/api/session?stopped=false&all=true", "ls --stopped": "/api/session?stopped=true"} {
		h := newHarness(t, false)
		out, req := h.mockOne(t, strings.Fields(args), "200 OK", `{"data":[{"sessionId":"ses_1","title":"Build feature","agent":"general","status":"working","startedAt":1,"exitedAt":null,"execution":{"executionId":3,"outcome":null}}],"cursor":{},"machines":[{"name":"mini","state":"connected"}]}`)
		if out.Code != 0 || h.sentinelRan() || out.Stderr != "" || req.Method != "GET" || req.Route != route {
			t.Errorf("%s: %+v %s %s", args, out, req.Method, req.Route)
		}
		if req.Headers["vibest-protocol"] != pingProtocolText() || req.Headers["vibest-caller"] != "cli" || req.Headers["vibest-project-id"] != mockProject {
			t.Errorf("%s: headers %v", args, req.Headers)
		}
		if _, ok := req.Headers["vibest-session-id"]; ok {
			t.Errorf("%s: session header", args)
		}
		if out.Stdout != "{\"data\":[{\"sessionId\":\"ses_1\",\"title\":\"Build feature\",\"agent\":\"general\",\"status\":\"working\",\"startedAt\":1,\"exitedAt\":null,\"execution\":{\"executionId\":3,\"outcome\":null},\"state\":\"running\"}],\"cursor\":{},\"machines\":[{\"name\":\"mini\",\"state\":\"connected\"}]}\n" {
			t.Errorf("%s: %s", args, out.Stdout)
		}
	}
}

func pingProtocolText() string {
	var ping struct {
		Protocol json.Number `json:"protocol"`
	}
	_ = json.Unmarshal([]byte(pingWith("x", "")), &ping)
	return ping.Protocol.String()
}

func TestLsFromAgentSessionSendsFullSessionHeaders(t *testing.T) {
	h := newHarness(t, false)
	server := spawnOneShotServer(t, h.sock, "200 OK", `{"data":[],"cursor":{},"machines":[]}`)
	out := h.run(t, []string{"ls"}, "VIBEST_SESSION_ID=ses_caller", "VIBEST_PROJECT_ID=prj_caller", "VIBEST_HARNESS=claude", "VIBEST_RUNTIME=herdr", "VIBEST_PROCESS=7")
	req := server.one(t)
	if out.Code != 0 || h.sentinelRan() || out.Stdout != "{\"data\":[],\"cursor\":{},\"machines\":[]}\n" {
		t.Errorf("%+v", out)
	}
	for name, want := range map[string]string{"vibest-caller": "session", "vibest-session-id": "ses_caller", "vibest-project-id": "prj_caller", "vibest-harness": "claude", "vibest-runtime": "herdr", "vibest-process": "7"} {
		if req.Headers[name] != want {
			t.Errorf("%s: %q", name, req.Headers[name])
		}
	}
	if _, ok := req.Headers["vibest-cwd"]; !ok {
		t.Error("missing vibest-cwd")
	}
}

func TestResultAddsStateAndFormatsErrors(t *testing.T) {
	h := newHarness(t, false)
	out, req := h.mockOne(t, []string{"result", "ses_abc"}, "200 OK", `{"sessionId":"ses_abc","title":"Check tests","agent":"general","exitReason":"stopped","reply":null}`)
	if out.Code != 0 || req.Route != "/api/session/ses_abc" || out.Stderr != "" || out.Stdout != "{\"sessionId\":\"ses_abc\",\"title\":\"Check tests\",\"agent\":\"general\",\"exitReason\":\"stopped\",\"reply\":null,\"state\":\"stopped\"}\n" {
		t.Errorf("%+v %s", out, req.Route)
	}
	out, _ = h.mockOne(t, []string{"result", "ses_a"}, "409 Conflict", `{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"]}`)
	if out.Code != 1 || h.sentinelRan() || out.Stdout != "" || out.Stderr != "AmbiguousSession: ses_a matches ses_a1, ses_a2; retry with more characters of the session id\n" {
		t.Errorf("%+v", out)
	}
}

func TestReadHandlesQueryParamsAndStderrTerminalAndViewNotices(t *testing.T) {
	h := newHarness(t, false)
	out, req := h.mockOne(t, []string{"read", "ses_9", "-n", "40"}, "200 OK", `{"text":"line 1\nline 2","terminal":{"runtime":"herdr","target":{"workspace":"ws1","pane":"%9"}},"view":"open herdr"}`)
	if out.Code != 0 || req.Route != "/api/session/ses_9/read?lines=40" || out.Stdout != "line 1\nline 2\n" || out.Stderr != "terminal here: pane=%9 workspace=ws1\nnot shown here: open herdr\n" {
		t.Errorf("%+v %s", out, req.Route)
	}
	out, req = h.mockOne(t, []string{"read", "ses_9"}, "200 OK", `{"text":"remote ok","terminal":{"runtime":"hc","machine":"box","target":{"pane":"p1"}}}`)
	if out.Code != 0 || h.sentinelRan() || req.Route != "/api/session/ses_9/read" || out.Stdout != "remote ok\n" || out.Stderr != "" {
		t.Errorf("%+v %s", out, req.Route)
	}
}

func TestUnreachableServerReportsServerUnavailableForAgentAndFailedAutostartForCLI(t *testing.T) {
	h := newHarness(t, false)
	agent := h.run(t, []string{"ls"}, "VIBEST_SESSION_ID=ses_caller")
	if agent.Code != 1 || h.sentinelRan() || agent.Stdout != "" || !strings.HasPrefix(agent.Stderr, "ServerUnavailable: vibestd is unreachable on ") {
		t.Errorf("%+v", agent)
	}
	failing := filepath.Join(h.dir, "failing-server")
	testkit.WriteExecutable(t, failing, "#!/bin/sh\necho 'MigrationFailed: schema mismatch' >&2\nexit 1\n")
	cli := baseCommand(h.dir, failing, h.dir, "ls").run(t)
	if cli.Code != 1 || cli.Stdout != "" || cli.Stderr != "ServerUnavailable: MigrationFailed: schema mismatch\n" {
		t.Errorf("%+v", cli)
	}
}

func TestProtocolMismatch426And409ReportIncompatibleServerNatively(t *testing.T) {
	for _, c := range []struct{ status, body, version string }{
		{"426 Upgrade Required", `{"message":"upgrade"}`, "unknown"},
		{"409 Conflict", `{"_tag":"ProtocolRejected","protocol":21,"version":"9.0.0","message":"mismatch","action":"vibest update","method":"session.list","callerProtocol":"20"}`, "9.0.0"},
	} {
		h := newHarness(t, true)
		out, _ := h.mockOne(t, []string{"ls", "-a"}, c.status, c.body)
		if out.Code != 1 || out.Stdout != "" || !strings.HasPrefix(out.Stderr, "IncompatibleServer: ") || !strings.Contains(out.Stderr, c.version) || !strings.Contains(out.Stderr, "vibest update") {
			t.Errorf("%s: %+v", c.status, out)
		}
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

func TestSessionLinkUnlinkPayloadsNullStrippingValidationAndMutatingPolicy(t *testing.T) {
	h := newHarness(t, false)
	out, req := h.mockOne(t, []string{"session", "link", "ses_1", "ses_2"}, "200 OK", `{"edges":[{"from":{"sessionId":"ses_1","machine":null},"to":{"sessionId":"ses_2","machine":"mini"}}]}`)
	if out.Code != 0 || req.Method != "POST" || req.Route != "/api/session/link" || req.Body != `{"spec":{"_tag":"Mutual","sessions":[{"sessionId":"ses_1"},{"sessionId":"ses_2"}]}}` || out.Stdout != "{\"edges\":[{\"from\":{\"sessionId\":\"ses_1\"},\"to\":{\"sessionId\":\"ses_2\",\"machine\":\"mini\"}}]}\n" {
		t.Errorf("link: %+v %+v", out, req)
	}
	out, req = h.mockOne(t, []string{"session", "unlink", "--to", "ses_2", "ses_1"}, "200 OK", `{"edges":[]}`)
	if out.Code != 0 || req.Route != "/api/session/unlink" || req.Body != `{"spec":{"_tag":"Directed","from":[{"sessionId":"ses_1"}],"to":[{"sessionId":"ses_2"}]}}` {
		t.Errorf("unlink: %+v %+v", out, req)
	}
	out, req = h.mockOne(t, []string{"session", "link", "--chain", "ses_1", "ses_2", "ses_3"}, "200 OK", `{"edges":[]}`)
	if out.Code != 0 || req.Body != `{"spec":{"_tag":"Chain","sessions":[{"sessionId":"ses_1"},{"sessionId":"ses_2"},{"sessionId":"ses_3"}]}}` {
		t.Errorf("chain: %+v %+v", out, req)
	}
	both := h.run(t, []string{"session", "link", "--chain", "--to", "ses_2", "ses_1"})
	if both.Code != 1 || both.Stderr != "EmptyInput: give --chain or --to, not both\n" {
		t.Errorf("both: %+v", both)
	}
	eof, _ := h.mockScript(t, []string{"session", "link", "ses_1", "ses_2"}, nil)
	if eof.Code != 1 || !strings.Contains(eof.Stderr, "ECONNRESET") || h.sentinelRan() {
		t.Errorf("eof: %+v", eof)
	}
}

func TestAutomationLsPauseResumeAndRemoveMatchContractAndMutatingPolicy(t *testing.T) {
	h := newHarness(t, false)
	item := `{"id":"aut_1","name":"job","projectId":"prj_1","directory":"/tmp","trigger":{"type":"every","every":"5m"},"tz":"UTC","action":{"type":"prompt","prompt":"hi"},"status":"paused","runCount":0,"failures":0,"createdAt":1,"updatedAt":1}`
	out, req := h.mockOne(t, []string{"automation", "ls", "--status", "active", "--session", "ses_1", "--limit", "5"}, "200 OK", `{"data":[],"cursor":{}}`)
	if out.Code != 0 || req.Method != "GET" || req.Route != "/api/automation?status=active&sessionId=ses_1&limit=5" || out.Stdout != "{\"data\":[],\"cursor\":{}}\n" {
		t.Errorf("ls: %+v %s", out, req.Route)
	}
	for _, verb := range []string{"pause", "resume"} {
		out, req = h.mockOne(t, []string{"automation", verb, "aut_1"}, "200 OK", item)
		if out.Code != 0 || req.Method != "POST" || req.Route != "/api/automation/aut_1/"+verb || out.Stdout != item+"\n" {
			t.Errorf("%s: %+v %s", verb, out, req.Route)
		}
	}
	out, req = h.mockOne(t, []string{"automation", "rm", "aut_1"}, "204 No Content", "")
	if out.Code != 0 || req.Method != "DELETE" || req.Route != "/api/automation/aut_1" || out.Stdout != "{\"removed\":\"aut_1\"}\n" {
		t.Errorf("rm: %+v %s", out, req.Route)
	}
	out, _ = h.mockOne(t, []string{"automation", "rm", "aut_missing"}, "404 Not Found", `{"_tag":"AutomationNotFound","automationId":"aut_missing","message":"no automation aut_missing"}`)
	if out.Code != 1 || out.Stderr != "AutomationNotFound: no automation aut_missing\n" {
		t.Errorf("rm missing: %+v", out)
	}
	out, _ = h.mockOne(t, []string{"automation", "pause", "aut_1"}, "500 Internal Server Error", `{"message":"boom"}`)
	if out.Code != 1 || out.Stderr != "HTTP 500: boom\n" || h.sentinelRan() {
		t.Errorf("pause 500: %+v", out)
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

func TestIssueLsGetCreateUpdateMatchHTTPContractAndStdout(t *testing.T) {
	h := newHarness(t, false)
	list := `{"data":[{"id":"iss_1","projectId":"prj_1","number":1,"title":"Alpha","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":1}],"cursor":{"next":"WyJwcmpfMSIsMV0"}}`
	item := `{"id":"iss_1","projectId":"prj_1","number":1,"title":"Alpha","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":1}`
	checks := []struct{ cmd, method, route, body, resp, want string }{
		{"issue ls", "GET", "/api/issue", "", list, list},
		{"issue ls --status in_progress --cursor WyJwcmpfMSIsMV0", "GET", "/api/issue?status=in_progress&cursor=WyJwcmpfMSIsMV0", "", `{"data":[],"cursor":{}}`, `{"data":[],"cursor":{}}`},
		{"issue get I-1", "GET", "/api/issue/I-1", "", item, item},
		{"issue create Ship --status in_progress --session ses_1 --artifact artifacts/plan.md", "POST", "/api/issue", `{"title":"Ship","status":"in_progress","sessions":["ses_1"],"artifacts":["artifacts/plan.md"]}`, item, item},
		{"issue update 35 --title Updated --status=in_review --add-session ses_2 --remove-session ses_1 --add-artifact https://example.com --remove-artifact artifacts/old.md", "PATCH", "/api/issue/35", `{"title":"Updated","status":"in_review","addSessions":["ses_2"],"removeSessions":["ses_1"],"addArtifacts":["https://example.com"],"removeArtifacts":["artifacts/old.md"]}`, item, item},
	}
	for _, c := range checks {
		if got := checkOK(t, h, c.cmd, c.method, c.route, c.body, c.resp); got != c.want+"\n" {
			t.Errorf("%s: %s", c.cmd, got)
		}
	}
}

func TestAttentionLsGetOpenReplyResolveAndEmptyReplyGuard(t *testing.T) {
	h := newHarness(t, false)
	item := `{"id":"att_1","projectId":"prj_1","sessionId":"ses_1","issueId":"iss_1","summary":"Review","createdAt":1,"updatedAt":1,"resolvedAt":null}`
	list := "[" + item + "]"
	page := `{"data":` + list + `,"cursor":{}}`
	checks := []struct{ cmd, method, route, body, resp string }{
		{"attention ls", "GET", "/api/attention?all=false", "", page},
		{"attention ls --all", "GET", "/api/attention?all=true", "", page},
		{"attention open Review --issue 35", "POST", "/api/attention", `{"summary":"Review","issue":"35"}`, item},
		{"attention reply att_1 Approved", "POST", "/api/attention/att_1/reply", `{"message":"Approved"}`, item},
		{"attention resolve att_1", "POST", "/api/attention/resolve", `{"id":"att_1"}`, list},
		{"attention resolve --all", "POST", "/api/attention/resolve", `{"all":true}`, list},
	}
	for _, c := range checks {
		if got := checkOK(t, h, c.cmd, c.method, c.route, c.body, c.resp); got != c.resp+"\n" {
			t.Errorf("%s: %s", c.cmd, got)
		}
	}
	blank := h.run(t, []string{"attention", "reply", "att_1", "   "})
	if blank.Code != 1 || blank.Stdout != "" || blank.Stderr != "EmptyInput: the message is empty\n" || h.sentinelRan() {
		t.Errorf("%+v", blank)
	}
}

func TestAttentionReplyReadsStdinAndRejectsBlankStdin(t *testing.T) {
	h := newHarness(t, false)
	item := `{"id":"att_1","projectId":"prj_1","summary":"Need decision","status":"answered","createdAt":1,"updatedAt":2}`
	server := spawnOneShotServer(t, h.sock, "200 OK", item)
	out := h.cmd("attention", "reply", "att_1", "-").input([]byte("Approved from stdin")).run(t)
	req := server.one(t)
	if out.Code != 0 || req.Method != "POST" || req.Route != "/api/attention/att_1/reply" || req.Body != `{"message":"Approved from stdin"}` || req.Headers["content-type"] != "application/json" || out.Stdout != item+"\n" {
		t.Errorf("%+v %+v", out, req)
	}
	blank := h.cmd("attention", "reply", "att_1", "-").input([]byte("   \n\t")).run(t)
	if blank.Code != 1 || blank.Stdout != "" || blank.Stderr != "EmptyInput: the message is empty\n" || h.sentinelRan() {
		t.Errorf("%+v", blank)
	}
}

func TestResourceListsHarnessAndAgentMatchQueriesAndTransforms(t *testing.T) {
	h := newHarness(t, false)
	data := `[{"id":"claude","binary":"claude","version":"2.0.1","minVersion":"2.0.0","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}},{"id":"pi","binary":"pi","status":{"type":"missing","message":"pi is not on PATH"},"listing":{"type":"pending"}}]`
	out, req := h.mockOne(t, []string{"harness", "ls", "--machine", "mini"}, "200 OK", `{"data":`+data+`,"cursor":{}}`)
	if out.Code != 0 || req.Route != "/api/harness" || req.Headers["vibest-machine"] != "mini" || out.Stdout != data+"\n" {
		t.Errorf("%+v %+v", out, req)
	}
	agents := `{"data":[{"id":"general","description":"Worker","plugin":"builtin","harness":null,"provider":null,"model":null,"mcpServers":null,"warnings":null,"system":"HIDDEN"}],"invalid":[{"id":null,"source":"/bad.md","error":"invalid frontmatter","plugin":"vibest.agent-files"}],"cursor":{}}`
	if got := checkOK(t, h, "agent ls --machine=studio", "GET", "/api/agent", "", agents); got != "{\"agents\":[{\"id\":\"general\",\"description\":\"Worker\",\"plugin\":\"builtin\"}],\"invalid\":[{\"source\":\"/bad.md\",\"error\":\"invalid frontmatter\",\"plugin\":\"vibest.agent-files\"}]}\n" {
		t.Error(got)
	}
}

func TestMutatingCommandsFormat4xx5xxDisconnectAndProtocolMismatchNatively(t *testing.T) {
	h := newHarness(t, false)
	checkErr(t, h, []string{"issue", "create", ""}, "422 Unprocessable Entity", `{"_tag":"InvalidIssue","message":"title must not be empty"}`, "InvalidIssue: title must not be empty\n")
	checkErr(t, h, []string{"issue", "update", "I-99", "--status", "done"}, "404 Not Found", `{"_tag":"IssueNotFound","ref":"I-99"}`, "IssueNotFound: no issue I-99 in this project\n")
	checkErr(t, h, []string{"issue", "update", "iss_a", "--status", "done"}, "409 Conflict", `{"_tag":"AmbiguousIssue","prefix":"iss_a","matches":["iss_a1","iss_a2"]}`, "AmbiguousIssue: iss_a matches iss_a1, iss_a2; retry with more characters of the issue id\n")
	checkErr(t, h, []string{"attention", "open", "Help"}, "422 Unprocessable Entity", `{"_tag":"NotInRepository","path":"/tmp/plain"}`, "NotInRepository: /tmp/plain is not inside a git repository\n")
	checkErr(t, h, []string{"attention", "reply", "att_1", "yes"}, "403 Forbidden", `{"_tag":"Forbidden","method":"attention.reply","message":"user only"}`, "Forbidden: user only\n")
	checkErr(t, h, []string{"attention", "reply", "att_1", "yes"}, "503 Service Unavailable", `{"_tag":"ServerStopping","method":"attention.reply"}`, "ServerStopping: vibestd is stopping to be replaced; attention.reply was not run and nothing was recorded. Run it again once vibestd is back (vibest server status)\n")
	checkErr(t, h, []string{"attention", "resolve", "att_9"}, "404 Not Found", `{"_tag":"AttentionNotFound","ref":"att_9"}`, "AttentionNotFound: no attention item att_9 in this project\n")
	checkErr(t, h, []string{"issue", "create", "bad"}, "400 Bad Request", "plain bad request", "HTTP 400: plain bad request\n")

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

	for _, c := range []struct{ status, body, version string }{
		{"426 Upgrade Required", `{"message":"upgrade"}`, "unknown"},
		{"409 Conflict", `{"_tag":"ProtocolRejected","protocol":21,"version":"9.0.0","message":"mismatch","action":"vibest update","method":"issue.create","callerProtocol":"20"}`, "9.0.0"},
	} {
		out, _ := h.mockOne(t, []string{"issue", "create", "hello"}, c.status, c.body)
		if out.Code != 1 || out.Stdout != "" || !strings.HasPrefix(out.Stderr, "IncompatibleServer: ") || !strings.Contains(out.Stderr, c.version) || h.sentinelRan() {
			t.Errorf("%s: %+v", c.status, out)
		}
	}
}

func TestResourceUsageErrorsAndUnreachableAgentAreHandledNatively(t *testing.T) {
	h := newHarness(t, false)
	for _, cmd := range []string{"issue ls --status bogus", "issue create --bogus title", "attention ls -a", "attention resolve -a", "harness ls -m mini", "agent ls -m mini"} {
		args := strings.Split(cmd, " ")
		expectUsageError(t, h.run(t, args), args)
	}
	agent := h.run(t, []string{"issue", "ls"}, "VIBEST_SESSION_ID=ses_agent1")
	if agent.Code != 1 || !strings.HasPrefix(agent.Stderr, "ServerUnavailable: vibestd is unreachable on ") || h.sentinelRan() {
		t.Errorf("%+v", agent)
	}
}

func TestSendInlineAndRemoteReplyMatchRequestAndOutputJSON(t *testing.T) {
	h := newHarness(t, false)
	server := spawnScriptedServer(t, h.sock, ok200(pingReply(true)), ok200(`{"sessionId":"ses_full"}`))
	out := h.run(t, []string{"send", "ses_1", "--", "-hello world"}, "VIBEST_SESSION_ID=ses_caller", "VIBEST_PROJECT_ID=prj_1")
	reqs := server.wait(t)
	if out.Code != 0 || h.sentinelRan() || out.Stderr != "" || len(reqs) != 2 {
		t.Fatalf("%+v %d", out, len(reqs))
	}
	if reqs[0].Method != "GET" || reqs[0].Route != "/api/server/ping" || reqs[1].Method != "POST" || reqs[1].Route != "/api/session/ses_1/send" {
		t.Errorf("%+v", reqs)
	}
	if reqs[1].Headers["content-type"] != "application/json" || reqs[1].Headers["vibest-caller"] != "session" || reqs[1].Headers["vibest-session-id"] != "ses_caller" {
		t.Errorf("%v", reqs[1].Headers)
	}
	body := decoded(t, reqs[1].Body).(map[string]any)
	if body["message"] != "-hello world" || !isUUIDv4(body["request"].(string)) || out.Stdout != "{\"sessionId\":\"ses_full\",\"queued\":true}\n" {
		t.Errorf("%v %s", body, out.Stdout)
	}
	_ = os.Remove(h.sock)
	server = spawnScriptedServer(t, h.sock, ok200(pingReply(false)), ok200(`{"sessionId":"ses_remote","machine":"mini"}`))
	out = h.run(t, []string{"send", "ses_r", "ping"})
	reqs = server.wait(t)
	if out.Code != 0 || reqs[1].Route != "/api/session/ses_r/send" || reqs[1].Body != `{"message":"ping"}` || out.Stdout != "{\"sessionId\":\"ses_remote\",\"machine\":\"mini\",\"queued\":true}\n" {
		t.Errorf("%+v %+v", out, reqs)
	}
}

func TestSendRecoversOnDropWithSameUUIDWhenRequestsSupportedAndNeverRetriesOtherwise(t *testing.T) {
	h := newHarness(t, false)
	out, reqs := h.mockScript(t, []string{"send", "ses_1", "hi"}, ok200(pingReply(true)), nil, ok200(pingReply(true)), ok200(`{"sessionId":"ses_1"}`))
	if out.Code != 0 || h.sentinelRan() || len(reqs) != 4 {
		t.Fatalf("%+v %d", out, len(reqs))
	}
	for i, route := range []string{"/api/server/ping", "/api/session/ses_1/send", "/api/server/ping", "/api/session/ses_1/send"} {
		if reqs[i].Route != route {
			t.Errorf("%d: %s", i, reqs[i].Route)
		}
	}
	first := decoded(t, reqs[1].Body).(map[string]any)["request"].(string)
	second := decoded(t, reqs[3].Body).(map[string]any)["request"].(string)
	if !isUUIDv4(first) || first != second || out.Stdout != "{\"sessionId\":\"ses_1\",\"queued\":true}\n" {
		t.Errorf("%s %s %s", first, second, out.Stdout)
	}
	out, reqs = h.mockScript(t, []string{"send", "ses_1", "hi"}, ok200(pingReply(false)), nil)
	if out.Code != 1 || h.sentinelRan() || out.Stdout != "" || out.Stderr == "" || len(reqs) != 2 || reqs[1].Body != `{"message":"hi"}` {
		t.Errorf("%+v %+v", out, reqs)
	}
}

func TestSendStdinReadsMessageRejectsEmptyAndHandlesLargeAndEarlyExitFallbacks(t *testing.T) {
	h := newHarness(t, false)
	server := spawnScriptedServer(t, h.sock, ok200(pingReply(false)), ok200(`{"sessionId":"ses_1"}`))
	out := h.cmd("send", "ses_1", "-").input([]byte("line 1\nline 2\n")).run(t)
	reqs := server.wait(t)
	if out.Code != 0 || h.sentinelRan() || reqs[1].Body != `{"message":"line 1\nline 2\n"}` || out.Stdout != "{\"sessionId\":\"ses_1\",\"queued\":true}\n" {
		t.Errorf("%+v %+v", out, reqs)
	}
	empty := h.run(t, []string{"send", "ses_1", "   "})
	if empty.Code != 1 || empty.Stdout != "" || empty.Stderr != "EmptyInput: the message is empty\n" {
		t.Errorf("%+v", empty)
	}
	_ = os.Remove(h.sock)
	server = spawnScriptedServer(t, h.sock, ok200(`{"protocol":999,"version":"9.0.0","capabilities":{"requests":true}}`))
	mismatch := h.cmd("send", "ses_1", "-").input(bytes.Repeat([]byte("x"), 192*1024)).run(t)
	server.wait(t)
	if mismatch.Code != 1 || mismatch.Stdout != "" || !strings.HasPrefix(mismatch.Stderr, "IncompatibleServer: ") || !strings.Contains(mismatch.Stderr, "protocol 999") || h.sentinelRan() {
		t.Errorf("%+v", mismatch)
	}
}

func TestInterruptStopAndArchiveMatchHTTPContractsAndStdout(t *testing.T) {
	h := newHarness(t, false)
	for _, c := range []struct {
		args       []string
		route, out string
	}{
		{[]string{"interrupt", "ses_1"}, "/api/session/ses_1/interrupt", `{"sessionId":"ses_1","message":"interrupted"}`},
		{[]string{"stop", "ses_2"}, "/api/session/ses_2/stop", `{"sessionId":"ses_2","message":"stopped"}`},
	} {
		out, req := h.mockOne(t, c.args, "200 OK", c.out)
		_, typed := req.Headers["content-type"]
		if out.Code != 0 || h.sentinelRan() || req.Method != "POST" || req.Route != c.route || typed || req.Body != "" || out.Stdout != c.out+"\n" {
			t.Errorf("%q: %+v %+v", c.args, out, req)
		}
	}
	archive := `{"sessionId":"ses_3","processes":"exited","pane":"closed","workspace":"none","worktree":"kept","path":"/tmp/wt","branches":[],"reasons":[]}`
	out, req := h.mockOne(t, []string{"archive", "--keep-worktree", "ses_3"}, "200 OK", archive)
	if out.Code != 0 || req.Method != "POST" || req.Route != "/api/session/ses_3/archive" || req.Headers["content-type"] != "application/json" || req.Body != `{"keepWorktree":true}` || out.Stdout != archive+"\n" {
		t.Errorf("archive: %+v %+v", out, req)
	}
	out, req = h.mockOne(t, []string{"archive", "ses_4"}, "200 OK", "null")
	if out.Code != 0 || req.Body != `{"keepWorktree":false}` || out.Stdout != "null\n" {
		t.Errorf("archive null: %+v %+v", out, req)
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
		{[]string{"send", "ses_1", "hi"}, true, "503 Service Unavailable", `{"_tag":"ServerStopping","method":"session.send"}`, "ServerStopping: vibestd is stopping to be replaced; session.send was not run and nothing was recorded. Run it again once vibestd is back (vibest server status)\n"},
		{[]string{"interrupt", "ses_1"}, false, "409 Conflict", `{"_tag":"SessionBusy","sessionId":"ses_1","message":"session busy"}`, "SessionBusy: session busy\n"},
		{[]string{"stop", "ses_1"}, false, "403 Forbidden", `{"_tag":"Forbidden","method":"session.stop","message":"not started by this session"}`, "Forbidden: not started by this session\n"},
		{[]string{"archive", "ses_1"}, false, "503 Service Unavailable", `{"_tag":"RuntimeUnreachable","session":"ses_1","message":"herdr offline"}`, "RuntimeUnreachable: herdr offline\n"},
		{[]string{"archive", "ses_1"}, false, "400 Bad Request", `{"_tag":"FutureTag","code":7}`, "FutureTag\n"},
		{[]string{"send", "ses_1", "hi"}, true, "500 Internal Server Error", "plain server crash", "HTTP 500: plain server crash\n"},
		{[]string{"stop", "ses_1"}, false, "200 OK", "not-json", "InvalidResponse: malformed JSON response\n"},
	}
	for _, c := range cases {
		h := newHarness(t, false)
		var steps []*mockStep
		if c.needsPing {
			steps = append(steps, ok200(pingReply(true)))
		}
		out, _ := h.mockScript(t, c.args, append(steps, reply(c.status, c.body))...)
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

func TestProtocolMismatchAndInvalidFlagsAreHandledNativelyBeforeMutation(t *testing.T) {
	h := newHarness(t, false)
	for _, args := range [][]string{{"send", "ses_1"}, {"send", "ses_1", "--file", "a.txt", "hello"}, {"stop", "--unknown", "ses_1"}} {
		expectUsageError(t, h.run(t, args), args)
	}
	for _, c := range []struct {
		args []string
		step *mockStep
	}{
		{[]string{"stop", "ses_1"}, reply("426 Upgrade Required", `{"message":"upgrade"}`)},
		{[]string{"stop", "ses_1"}, reply("409 Conflict", `{"_tag":"ProtocolRejected","protocol":21,"version":"9.0.0","message":"mismatch","action":"vibest update","method":"session.stop","callerProtocol":"20"}`)},
		{[]string{"send", "ses_1", "hello"}, ok200(`{"protocol":999,"version":"9.0.0","capabilities":{"requests":true}}`)},
	} {
		mismatch := newHarness(t, false)
		out, _ := mismatch.mockScript(t, c.args, c.step)
		if out.Code != 1 || out.Stdout != "" || !strings.HasPrefix(out.Stderr, "IncompatibleServer: ") || mismatch.sentinelRan() {
			t.Errorf("%q: %+v", c.args, out)
		}
	}
}

func TestAutomationGetAndRunNowMatchContract(t *testing.T) {
	h := newHarness(t, false)
	item := `{"id":"aut_1","name":"job","projectId":"prj_1","directory":"/tmp","trigger":{"type":"every","every":"1h"},"tz":"UTC","action":{"type":"prompt","prompt":"hi"},"status":"active","runCount":0,"failures":0,"createdAt":1,"updatedAt":1}`
	for _, c := range []struct {
		args          []string
		method, route string
	}{
		{[]string{"automation", "get", "aut_1"}, "GET", "/api/automation/aut_1"},
		{[]string{"automation", "run-now", "aut_1"}, "POST", "/api/automation/aut_1/run-now"},
	} {
		out, reqs := h.mockScript(t, c.args, ok200(pingWith("0.0.1", `"projectClone":true`)), ok200(item))
		if out.Code != 0 || len(reqs) != 2 || reqs[0].Route != "/api/server/ping" || reqs[1].Method != c.method || reqs[1].Route != c.route || out.Stdout != item+"\n" {
			t.Errorf("%q: %+v %+v", c.args, out, reqs)
		}
	}
	if h.sentinelRan() {
		t.Error("server started")
	}
}
