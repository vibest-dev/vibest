package cli

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func apiCase(t *testing.T, argv ...string) parityResult {
	return runParity(t, binaryVersion(t), &parityCase{Argv: argv, Agent: true})
}

func lastRequest(t *testing.T, got parityResult) []any {
	if len(got.requests) == 0 {
		t.Fatalf("no request: %+v", got)
	}
	return got.requests[len(got.requests)-1].([]any)
}

func TestApiSendsFlagsAsTheFieldsTheyName(t *testing.T) {
	got := apiCase(t, "api", "session.send", "--session-id", "a b", "--text", "hi", "--delivery", "steer")
	if got.code != 0 {
		t.Fatalf("exit %d: %s", got.code, got.stderr)
	}
	if request := lastRequest(t, got); request[0] != "POST" || request[1] != "/api/session/a%20b/send" || request[2] != `{"text":"hi","delivery":"steer"}` {
		t.Fatalf("request %v", request)
	}
	if got.stdout != "{\"sessionId\":\"ses_1\"}\n" {
		t.Fatalf("stdout %q", got.stdout)
	}
}

func TestApiWritesABinaryAnswerToStdoutUnchanged(t *testing.T) {
	called := callEndpoint(t, []string{"api", "fs.read", "--path", "artifacts/plan.md"}, nil, ok200(fullPing()), ok200("one\r\ntwo"))
	if called.out.Code != 0 || called.out.Stdout != "one\r\ntwo" {
		t.Fatalf("%+v", called.out)
	}
	if route := called.requests[len(called.requests)-1].Route; route != "/api/fs/read?path=artifacts%2Fplan.md" {
		t.Fatalf("route %q", route)
	}
}

func TestApiSendsALocationFlagAsItsBracketedQueryKey(t *testing.T) {
	called := callEndpoint(t, []string{"api", "vcs.get", "--location[project]", "prj_1"}, nil, ok200(fullPing()), ok200(`{"location":{"type":"project","projectId":"prj_1","directory":"/r"},"provider":"git","branch":{}}`))
	if route := called.requests[len(called.requests)-1].Route; called.out.Code != 0 || route != "/api/vcs?location[project]=prj_1" {
		t.Fatalf("%+v %q", called.out, route)
	}
}

func TestApiRepeatsArrayFlagsAndMergesDataUnderFlags(t *testing.T) {
	got := apiCase(t, "api", "issue.create", "--title", "Ship", "--artifacts", "a", "--artifacts", "b", "--data", `{"title":"old","sessions":[`+firstRef+`,`+secondRef+`]}`)
	if got.code != 0 {
		t.Fatalf("exit %d: %s", got.code, got.stderr)
	}
	request := lastRequest(t, got)
	if request[1] != "/api/issue" || request[2] != `{"title":"Ship","sessions":[`+firstRef+`,`+secondRef+`],"artifacts":["a","b"]}` {
		t.Fatalf("request %v", request)
	}
}

func TestApiRunPlacesTheSessionInTheBodyWithoutRouting(t *testing.T) {
	called := callEndpoint(t, []string{"api", "session.run", "--prompt", "task", "--environment-id", peerEnvironmentID, "--data", `{"callerEnv":{},"with":[` + firstRef + `]}`}, nil, ok200(fullPing()), ok200(sessionAckBody))
	req := called.requests[1]
	want := `{"environmentId":"` + peerEnvironmentID + `","prompt":"task","callerEnv":{},"with":[` + firstRef + `]}`
	if called.out.Code != 0 || req.Route != "/api/session/run" || req.Headers[sock.HeaderEnvironmentID] != "" || !sameJSON(t, req.Body, want) {
		t.Errorf("%+v %+v", called.out, req)
	}
}

func TestApiSendsAnEnvironmentIDAsGivenForVibestdToRefuse(t *testing.T) {
	call := func(args ...string) testkit.Request {
		called := callEndpoint(t, append([]string{"api"}, args...), nil, ok200(fullPing()), reply("403 Forbidden", `{"_tag":"InvalidCaller","message":"no"}`))
		if called.out.Code != 1 || !strings.HasPrefix(called.out.Stderr, "InvalidCaller: no") || len(called.requests) != 2 {
			t.Fatalf("%q: %+v", args, called)
		}
		return called.requests[1]
	}
	if req := call("environment.remove", "--environment-id", "mini"); req.Route != "/api/environment/mini" {
		t.Errorf("path: %+v", req)
	}
	if req := call("session.run", "--prompt", "task", "--environment-id", "mini"); !strings.Contains(req.Body, `"environmentId":"mini"`) {
		t.Errorf("body: %+v", req)
	}
	for _, id := range []string{"mini", ""} {
		req := call("harness.list", "--environment-id", id)
		if sent, ok := req.Headers[sock.HeaderEnvironmentID]; !ok || sent != id {
			t.Errorf("header %q: %+v", id, req)
		}
	}
}

func TestApiPutsQueryFieldsInTheQuery(t *testing.T) {
	got := apiCase(t, "api", "session.list", "--all-projects", "--limit", "5")
	if got.code != 0 {
		t.Fatalf("exit %d: %s", got.code, got.stderr)
	}
	if request := lastRequest(t, got); request[0] != "GET" || request[1] != "/api/session?allProjects=true&limit=5" {
		t.Fatalf("request %v", request)
	}
}

func TestApiTakesFlagsLiterallyAndReadsAFileOrStdinOnlyForData(t *testing.T) {
	file := filepath.Join(testkit.TempDir(t), "data.json")
	if err := os.WriteFile(file, []byte(`{"text":"from a file"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		argv  []string
		stdin []byte
		want  string
	}{
		{[]string{"--text", "@reviewer look"}, nil, `{"text":"@reviewer look"}`},
		{[]string{"--text", "-"}, []byte("unread"), `{"text":"-"}`},
		{[]string{"--data", "@" + file}, nil, `{"text":"from a file"}`},
		{[]string{"--data", "-"}, []byte(`{"text":"from stdin"}`), `{"text":"from stdin"}`},
	} {
		sent := callEndpoint(t, append([]string{"api", "session.send", "--session-id", "ses_1"}, c.argv...), c.stdin, ok200(pingReply(true)), ok200(`{"sessionId":"ses_1"}`))
		last := sent.requests[len(sent.requests)-1]
		if sent.out.Code != 0 || last.Body != c.want {
			t.Errorf("%q: %s %+v", c.argv, last.Body, sent.out)
		}
	}
}

func TestApiRefusesAMissingRequiredFieldAsAUsageError(t *testing.T) {
	got := apiCase(t, "api", "session.send", "--session-id", "ses_1")
	if got.code != 2 || got.stderr != "InvalidInput: --text is required\n" || len(got.requests) != 0 {
		t.Fatalf("got %+v", got)
	}
	got = apiCase(t, "api", "session.link", "--data", "[]")
	if got.code != 2 || got.stderr != "InvalidInput: --data must be a JSON object\n" {
		t.Fatalf("got %+v", got)
	}
}

func TestApiAloneListsTheGroupsWithTheirCountAndDescription(t *testing.T) {
	got := apiCase(t, "api")
	lines := strings.Split(strings.TrimSuffix(got.stdout, "\n"), "\n")
	if got.code != 0 || len(lines) != len(Groups)+2 || lines[len(Groups)] != "" || lines[len(Groups)+1] != apiFind {
		t.Fatalf("got %+v", got)
	}
	for i, group := range Groups {
		fields := strings.Fields(lines[i])
		count := len(groupOperations(group.Name))
		if group.About == "" || count == 0 || fields[0] != group.Name || fields[1] != strconv.Itoa(count) || !strings.HasSuffix(lines[i], "  "+group.About) {
			t.Errorf("line %q for group %+v with %d operations", lines[i], group, count)
		}
	}
	if strings.Contains(got.stdout, "remote") {
		t.Errorf("lists a group only another vibestd may call: %q", got.stdout)
	}
}

func TestApiGroupListsItsOperationsOneLineEach(t *testing.T) {
	got := apiCase(t, "api", "issue")
	want := "issue.create  Create an issue in the project\nissue.list    List issues\nissue.update  Update an issue\nissue.get     Get one issue and its sessions\n"
	if got.code != 0 || got.stdout != want || len(got.requests) != 0 {
		t.Fatalf("got %+v", got)
	}
}

func TestApiOperationHelpShowsTheDescriptionFieldsAndAnExample(t *testing.T) {
	got := apiCase(t, "api", "issue.update", "--help")
	for _, want := range []string{
		"Update an issue\n",
		"PATCH /api/issue/{issueId}",
		"--issue-id", "string, required  An issue in this project: its number",
		"addSessions (in --data)", "object[]  Link a session to it. Repeat for each",
		"--status", "string, one of: backlog,",
		"Example:\n  vibest api issue.update --issue-id <issue-id>\n",
	} {
		if got.code != 0 || !strings.Contains(got.stdout, want) {
			t.Errorf("no %q in %+v", want, got)
		}
	}
}

func TestApiSearchListsTheOperationsMatchingEveryWord(t *testing.T) {
	got := apiCase(t, "api", "--search", "LIST sessions")
	if got.code != 0 || got.stdout != "session.list  List sessions\n" {
		t.Fatalf("got %+v", got)
	}
	got = apiCase(t, "api", "--search", "secret")
	lines := strings.Split(strings.TrimSuffix(got.stdout, "\n"), "\n")
	if got.code != 0 || len(lines) != len(searchOperations("secret")) || !strings.Contains(got.stdout, "\nsecret.readFile   Read a file with placeholders\n") {
		t.Fatalf("got %+v", got)
	}
	got = apiCase(t, "api", "--search", "no such words")
	if got.code != 0 || got.stdout != "" || got.stderr != "No operation matches no such words; vibest api lists the groups\n" {
		t.Fatalf("got %+v", got)
	}
}

func TestApiResolvesLocalPathsAgainstTheCallerDirectoryAndSendsEnvironment(t *testing.T) {
	h := newHarness(t, false)
	call := func(routedPath bool, args ...string) []string {
		_ = os.Remove(h.sock)
		steps := []*mockStep{ok200(pingReply(true)), malformed("200 OK", `{}`)}
		if routedPath {
			steps = append([]*mockStep{ok200(localEnvironments)}, steps...)
		}
		server := spawnScriptedServer(t, h.sock, steps...)
		out := h.run(t, args, "VIBEST_SESSION_ID=ses_caller")
		reqs := server.wait(t)
		last := reqs[len(reqs)-1]
		if out.Code != 0 {
			t.Fatalf("%q: %+v", args, out)
		}
		return []string{last.Route, last.Body, last.Headers[sock.HeaderEnvironmentID]}
	}
	here, err := filepath.EvalSymlinks(h.dir)
	if err != nil {
		t.Fatal(err)
	}
	create := []string{"api", "project.create", "--directory", "combo", "--repositories", "app", "--repositories", "/abs/sdk"}
	got := call(false, create...)
	want := `{"directory":"` + filepath.Join(here, "combo") + `","repositories":["` + filepath.Join(here, "app") + `","/abs/sdk"]}`
	if !sameJSON(t, got[1], want) || got[2] != "" {
		t.Errorf("local: %q", got)
	}
	got = call(true, append(create, "--environment-id", localEnvironmentID)...)
	if !sameJSON(t, got[1], want) || got[2] != localEnvironmentID {
		t.Errorf("explicit local: %q", got)
	}
	got = call(false, "api", "harness.list", "--environment-id", peerEnvironmentID)
	if got[0] != "/api/harness" || got[2] != peerEnvironmentID {
		t.Errorf("environment: %q", got)
	}
	got = call(false, "api", "experimental.environment.load", "--environment-id", peerEnvironmentID)
	if got[0] != "/api/experimental/environment/load" || got[2] != peerEnvironmentID {
		t.Errorf("environment load: %q", got)
	}
	got = call(true, "api", "project.add", "--directory", "repo", "--environment-id", peerEnvironmentID)
	if !sameJSON(t, got[1], `{"directory":"repo"}`) || got[2] != peerEnvironmentID {
		t.Errorf("remote path: %q", got)
	}
}

func TestApiOpenReadsForwardWithoutALocalProjectOrAWidenedSession(t *testing.T) {
	h := newHarness(t, false)
	issue := `{"issueId":"iss_1","projectId":"prj_1","number":1,"title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}`
	page := `{"data":[],"cursor":{}}`
	bodies := map[string]string{
		"issue.get":       `{"issue":` + issue + `,"sessions":[]}`,
		"issue.list":      page,
		"attention.list":  page,
		"automation.list": page,
		"worktree.list":   page,
		"session.list":    `{"data":[],"cursor":{},"environments":[]}`,
		"session.status":  `{}`,
	}
	run := func(env, id string) map[string]string {
		_ = os.Remove(h.sock)
		steps := []*mockStep{ok200(pingReply(true)), ok200(bodies[id])}
		if env == "" {
			steps = append([]*mockStep{ok200(localEnvironments)}, steps...)
		}
		server := spawnScriptedServer(t, h.sock, steps...)
		args := []string{"api", id, "--environment-id", peerEnvironmentID}
		if id == "issue.get" {
			args = append(args, "--issue-id", "iss_1")
		}
		var out outcome
		if env == "" {
			out = h.run(t, args)
		} else {
			out = h.run(t, args, env)
		}
		reqs := server.wait(t)
		if out.Code != 0 || len(reqs) != len(steps) {
			t.Fatalf("%s %q %+v requests %d", env, id, out, len(reqs))
		}
		return reqs[len(reqs)-1].Headers
	}
	for id := range bodies {
		headers := run("", id)
		if headers[sock.HeaderEnvironmentID] != peerEnvironmentID || headers["vibest-project-id"] != "" || headers["vibest-session-id"] != "" {
			t.Fatalf("user %s %+v", id, headers)
		}
	}
	session := run("VIBEST_SESSION_ID=ses_caller", "session.list")
	if session[sock.HeaderEnvironmentID] != peerEnvironmentID || session["vibest-project-id"] != "" || !strings.Contains(session["vibest-session-id"], "ses_caller") {
		t.Fatalf("session %+v", session)
	}
	for _, args := range [][]string{
		{"api", "issue.update", "--environment-id", peerEnvironmentID, "--issue-id", "iss_1"},
		{"api", "attention.open", "--environment-id", peerEnvironmentID, "--summary", "Help"},
	} {
		_ = os.Remove(h.sock)
		if out := h.run(t, args); out.Code != 2 {
			t.Fatalf("%q %+v", args, out)
		}
	}
}

func TestApiOffersEnvironmentOnlyWhenTheCallForwardsWithoutALocalProject(t *testing.T) {
	c := readContract(t)
	here := map[string]bool{}
	scoped := map[string]bool{}
	for _, methods := range c.Paths {
		for _, operation := range methods {
			here[operation.ID] = operation.Here != ""
			for _, parameter := range operation.Parameters {
				if parameter.In == "header" && parameter.Name == "vibest-project-id" && operation.Project != "open" {
					scoped[operation.ID] = true
				}
			}
		}
	}
	for _, op := range Operations {
		own := false
		for _, field := range op.Fields {
			if field.Name == "environmentId" {
				own = true
			}
		}
		want := !here[op.ID] && !scoped[op.ID] && !own
		if op.Environment != want {
			t.Errorf("%s: Environment %v, want %v", op.ID, op.Environment, want)
		}
	}
}

func TestApiHidesHookInboxAttachAndClaimButKeepsTheirOutput(t *testing.T) {
	hidden := []string{"hook.ready", "hook.prompt", "hook.executionEnd", "hook.guard", "inbox.take", "inbox.wait", "inbox.subscribe", "session.attach", "session.claim"}
	offered := map[string]bool{}
	for _, sub := range apiCommand().Subcommands {
		offered[sub.Name] = true
	}
	listed := apiCase(t, "api")
	session := apiCase(t, "api", "session")
	if listed.code != 0 || session.code != 0 || !strings.Contains(session.stdout, "session.launch") || strings.Contains(listed.stdout, "hook") || strings.Contains(listed.stdout, "inbox") {
		t.Fatalf("list %+v session %+v", listed, session)
	}
	for _, id := range hidden {
		if offered[id] || operationNamed(id) == nil {
			t.Errorf("%s offered %v metadata %v", id, offered[id], operationNamed(id) != nil)
		}
		searched := apiCase(t, "api", "--search", id)
		ran := apiCase(t, "api", id)
		if searched.stdout != "" || strings.Contains(session.stdout, id) || ran.code != 2 || !strings.Contains(ran.stderr, "unknown command") {
			t.Errorf("%s search %q run %+v", id, searched.stdout, ran)
		}
	}
	for _, id := range []string{"session.launch", "session.run", "debug.heapDump"} {
		if !offered[id] {
			t.Errorf("dropped %s", id)
		}
	}
}

func TestApiHelpUsesTheRequestShapeNotCuratedInputInstructions(t *testing.T) {
	send := apiCase(t, "api", "session.send", "--help")
	if send.code != 0 || strings.Contains(send.stdout, "or - to read") || !strings.Contains(send.stdout, "taken literally") {
		t.Fatalf("send %+v", send)
	}
	attention := apiCase(t, "api", "attention.open", "--help")
	if attention.code != 0 || strings.Contains(attention.stdout, "A file") || !strings.Contains(attention.stdout, `"type":"a2ui"`) {
		t.Fatalf("attention %+v", attention)
	}
	added := apiCase(t, "api", "mcp.add", "--help")
	if added.code != 0 || !strings.Contains(added.stdout, `'{"type":"local","command":["<command>"]}'`) {
		t.Fatalf("mcp.add %+v", added)
	}
	updated := apiCase(t, "api", "issue.update", "--help")
	got := apiCase(t, "api", "issue.get", "--help")
	if strings.Contains(updated.stdout, "outside a project") || !strings.Contains(got.stdout, "outside a project") {
		t.Fatalf("update %+v get %+v", updated, got)
	}
}
