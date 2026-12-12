package cli

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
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

func TestApiRepeatsArrayFlagsAndMergesDataUnderFlags(t *testing.T) {
	got := apiCase(t, "api", "issue.create", "--title", "Ship", "--sessions", "ses_1", "--sessions", "ses_2", "--data", `{"title":"old","artifacts":["a"]}`)
	if got.code != 0 {
		t.Fatalf("exit %d: %s", got.code, got.stderr)
	}
	request := lastRequest(t, got)
	if request[1] != "/api/issue" || request[2] != `{"title":"Ship","artifacts":["a"],"sessions":["ses_1","ses_2"]}` {
		t.Fatalf("request %v", request)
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
		"--issue-id          string, required  An issue: its number",
		"--add-sessions      string[]  Link a session to it. Repeat for each",
		"--status            string, one of: backlog,",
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

func TestApiResolvesLocalPathsAgainstTheCallerDirectoryAndSendsMachine(t *testing.T) {
	h := newHarness(t, false)
	call := func(args ...string) []string {
		_ = os.Remove(h.sock)
		server := spawnScriptedServer(t, h.sock, ok200(pingReply(true)), malformed("200 OK", `{}`))
		out := h.run(t, args, "VIBEST_SESSION_ID=ses_caller")
		reqs := server.wait(t)
		last := reqs[len(reqs)-1]
		if out.Code != 0 {
			t.Fatalf("%q: %+v", args, out)
		}
		return []string{last.Route, last.Body, last.Headers["vibest-machine"]}
	}
	here, err := filepath.EvalSymlinks(h.dir)
	if err != nil {
		t.Fatal(err)
	}
	got := call("api", "project.create", "--directory", "combo", "--repositories", "app", "--repositories", "/abs/sdk")
	want := `{"directory":"` + filepath.Join(here, "combo") + `","repositories":["` + filepath.Join(here, "app") + `","/abs/sdk"]}`
	if !sameJSON(t, got[1], want) || got[2] != "" {
		t.Errorf("local: %q", got)
	}
	got = call("api", "harness.list", "--machine", "mini")
	if got[0] != "/api/harness" || got[2] != "mini" {
		t.Errorf("machine: %q", got)
	}
	got = call("api", "experimental.machine.load", "--machine", "mini")
	if got[0] != "/api/experimental/machine/load?machine=mini" || got[2] != "" {
		t.Errorf("machine field: %q", got)
	}
	got = call("api", "project.add", "--directory", "repo", "--machine", "mini")
	if !sameJSON(t, got[1], `{"directory":"repo"}`) || got[2] != "mini" {
		t.Errorf("remote path: %q", got)
	}
}

func TestApiOffersMachineOnEveryOperationThatForwardsAndHasNoMachineFieldOfItsOwn(t *testing.T) {
	for _, op := range Operations {
		if op.Machine == slices.Contains([]string{"server.ping", "server.stop", "machine.add", "machine.connect", "machine.remove", "experimental.machine.load", "session.run"}, op.ID) {
			t.Errorf("%s: Machine %v", op.ID, op.Machine)
		}
	}
}
