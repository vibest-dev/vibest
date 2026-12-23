package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/harnessdetect"
	"github.com/vibest-dev/vibest/go/sock"
)

func headerOf(headers sock.Headers, name string) string {
	value, _ := headers.Get(name)
	return value
}

func TestUserCallerSendsItsFolderAndTheProjectItNames(t *testing.T) {
	ctx := CallerContext{Cwd: "/tmp/my repo", ProjectID: new("prj_1"), Process: "42"}
	want := map[string]string{sock.HeaderProtocol: sock.Protocol, sock.HeaderProjectId: "prj_1", sock.HeaderDirectory: "/tmp/my repo", sock.HeaderUserAgent: "vibest/" + Version}
	for _, headers := range []sock.Headers{ctx.headers(), mustHeaderList(t, ctx)} {
		for _, name := range []string{sock.HeaderProtocol, sock.HeaderSessionId, sock.HeaderProjectId, sock.HeaderDirectory, sock.HeaderHarness, sock.HeaderUserAgent} {
			got, present := headers.Get(name)
			if got != want[name] || present != (want[name] != "") {
				t.Errorf("%s: got %q present=%v", name, got, present)
			}
		}
	}
}

func TestUserCallerNamesTheHarnessAndAppItRunsIn(t *testing.T) {
	ctx := CallerContext{ProjectID: new("prj_1"), Detected: harnessdetect.Detect(map[string]string{"CLAUDECODE": "1", "CLAUDE_CODE_SESSION_ID": "c1", "CONDUCTOR_SESSION_ID": "w\"1"})}
	for _, headers := range []sock.Headers{ctx.headers(), mustHeaderList(t, ctx)} {
		if got := headerOf(headers, sock.HeaderHarness); got != `claude;session="c1"` {
			t.Errorf("harness: %q", got)
		}
		if got := headerOf(headers, sock.HeaderApp); got != `conductor;session="w\"1"` {
			t.Errorf("app: %q", got)
		}
	}
}

func TestUserCallerWithAnUnwritableDetectedIdStillCalls(t *testing.T) {
	ctx := CallerContext{Detected: harnessdetect.Detect(map[string]string{"CLAUDECODE": "1", "CLAUDE_CODE_SESSION_ID": "a\x01b", "CONDUCTOR_SESSION_ID": "中文"})}
	for _, headers := range []sock.Headers{ctx.headers(), mustHeaderList(t, ctx)} {
		if got := headerOf(headers, sock.HeaderHarness); got != "claude" {
			t.Errorf("harness: %q", got)
		}
		if got := headerOf(headers, sock.HeaderApp); got != "conductor" {
			t.Errorf("app: %q", got)
		}
	}
}

func mustHeaderList(t *testing.T, c CallerContext) sock.Headers {
	headers, err := c.apiHeaders().HeaderList()
	if err != nil {
		t.Fatal(err)
	}
	return headers
}

func TestSessionCallerLeavesProjectAndHarnessToTheSessionRow(t *testing.T) {
	ctx := CallerContext{Cwd: "/tmp/my repo/中文", SessionID: "ses_abc", Process: "99"}
	headers := ctx.headers()
	for name, want := range map[string]string{
		sock.HeaderSessionId: "ses_abc;process=99",
		sock.HeaderProjectId: "",
		sock.HeaderHarness:   "",
		sock.HeaderDirectory: "/tmp/my repo/中文",
	} {
		if got := headerOf(headers, name); got != want {
			t.Errorf("%s: got %q want %q", name, got, want)
		}
	}
}
