package cli

import (
	"os"
	"path/filepath"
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
	got := apiCase(t, "api", "session.send", "--session-id", "a b", "--message", "hi", "--steer")
	if got.code != 0 {
		t.Fatalf("exit %d: %s", got.code, got.stderr)
	}
	if request := lastRequest(t, got); request[0] != "POST" || request[1] != "/api/session/a%20b/send" || request[2] != `{"message":"hi","steer":true}` {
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
	got := apiCase(t, "api", "session.list", "--all", "--limit", "5")
	if got.code != 0 {
		t.Fatalf("exit %d: %s", got.code, got.stderr)
	}
	if request := lastRequest(t, got); request[0] != "GET" || request[1] != "/api/session?all=true&limit=5" {
		t.Fatalf("request %v", request)
	}
}

func TestApiReadsAStringFlagFromAFile(t *testing.T) {
	file := filepath.Join(testkit.TempDir(t), "summary.txt")
	if err := os.WriteFile(file, []byte("from a file"), 0o600); err != nil {
		t.Fatal(err)
	}
	got := apiCase(t, "api", "attention.open", "--summary", "@"+file)
	if request := lastRequest(t, got); request[2] != `{"summary":"from a file"}` {
		t.Fatalf("request %v (stderr %q)", request, got.stderr)
	}
}

func TestApiRefusesAMissingRequiredFieldAsAUsageError(t *testing.T) {
	got := apiCase(t, "api", "session.send", "--session-id", "ses_1")
	if got.code != 2 || got.stderr != "InvalidInput: --message is required\n" || len(got.requests) != 0 {
		t.Fatalf("got %+v", got)
	}
	got = apiCase(t, "api", "session.link", "--data", "[]")
	if got.code != 2 || got.stderr != "InvalidInput: --data must be a JSON object\n" {
		t.Fatalf("got %+v", got)
	}
}

func TestApiAloneListsOperationsByGroup(t *testing.T) {
	got := apiCase(t, "api")
	if got.code != 0 || !strings.Contains(got.stdout, "\nsession\n  session.list ") || strings.Contains(got.stdout, "remote.") {
		t.Fatalf("got %+v", got)
	}
}
