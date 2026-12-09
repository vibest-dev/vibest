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

func TestCLICallerEmitsProtocolCallerAndProjectOnly(t *testing.T) {
	ctx := CallerContext{Cwd: "/tmp/my repo", ProjectID: "prj_1", Harness: "claude", Process: "42"}
	headers := ctx.headers()
	want := map[string]string{sock.HeaderProtocol: sock.Protocol, sock.HeaderProjectId: "prj_1", sock.HeaderUserAgent: "vibest/" + Version}
	for _, name := range []string{sock.HeaderProtocol, "vibest-caller", "vibest-repository", sock.HeaderSessionId, sock.HeaderProjectId, sock.HeaderDirectory, sock.HeaderHarness, sock.HeaderUserAgent} {
		got, present := headers.Get(name)
		if got != want[name] || present != (want[name] != "") {
			t.Errorf("%s: got %q present=%v", name, got, present)
		}
	}
}

func TestUserCallerNamesTheHarnessAndAppItRunsIn(t *testing.T) {
	ctx := CallerContext{ProjectID: "prj_1", Detected: harnessdetect.Detect(map[string]string{"CLAUDECODE": "1", "CLAUDE_CODE_SESSION_ID": "c1", "CONDUCTOR_SESSION_ID": "w\"1"})}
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

func TestSessionCallerEmitsFullSessionIdentityHeaders(t *testing.T) {
	ctx := CallerContext{Cwd: "/tmp/my repo/中文", SessionID: "ses_abc", ProjectID: "prj_123", Harness: "pi", Process: "99"}
	headers := ctx.headers()
	for name, want := range map[string]string{
		"vibest-caller":      "",
		sock.HeaderSessionId: "ses_abc;process=99",
		sock.HeaderProjectId: "prj_123",
		sock.HeaderHarness:   "pi",
		sock.HeaderDirectory: "/tmp/my repo/中文",
		"vibest-repository":  "",
	} {
		if got := headerOf(headers, name); got != want {
			t.Errorf("%s: got %q want %q", name, got, want)
		}
	}
}

func TestUserOnlyRefusalMatchesTypescriptMessage(t *testing.T) {
	if got := userOnlyRefusal("project ls", "ses_42"); got != "Forbidden: an agent may not run vibest project ls. This shell carries agent session ses_42\nNext (the user): Ask the user to run `vibest project ls`. If you are the user, run it as `env -u VIBEST_SESSION_ID vibest project ls`, or open a terminal that was not started from an agent." {
		t.Error(got)
	}
	if got := userOnlyRefusal("", "ses_42"); got != "Forbidden: an agent may not run vibest. This shell carries agent session ses_42\nNext (the user): Ask the user to run `vibest`. If you are the user, run it as `env -u VIBEST_SESSION_ID vibest`, or open a terminal that was not started from an agent." {
		t.Error(got)
	}
}
