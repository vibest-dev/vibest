package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

func headerOf(headers sock.Headers, name string) string {
	value, _ := headers.Get(name)
	return value
}

func TestCLICallerEmitsProtocolCallerAndProjectOnly(t *testing.T) {
	ctx := CallerContext{Cwd: "/tmp/my repo", ProjectID: "prj_1", Harness: "claude", Process: "42"}
	headers := ctx.headers()
	want := map[string]string{sock.HeaderProtocol: sock.Protocol, sock.HeaderCaller: "user", sock.HeaderProjectId: "prj_1", sock.HeaderUserAgent: "vibest/" + Version}
	for _, name := range []string{sock.HeaderProtocol, sock.HeaderCaller, "vibest-repository", sock.HeaderSessionId, sock.HeaderProjectId, sock.HeaderDirectory, sock.HeaderHarness, sock.HeaderUserAgent} {
		got, present := headers.Get(name)
		if got != want[name] || present != (want[name] != "") {
			t.Errorf("%s: got %q present=%v", name, got, present)
		}
	}
}

func TestSessionCallerEmitsFullSessionIdentityHeaders(t *testing.T) {
	ctx := CallerContext{Cwd: "/tmp/my repo/中文", SessionID: "ses_abc", ProjectID: "prj_123", Harness: "pi", Process: "99"}
	headers := ctx.headers()
	for name, want := range map[string]string{
		sock.HeaderCaller:    "session",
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
	if got := userOnlyRefusal("project ls", "ses_42"); got != "Forbidden: an agent may not run vibest project ls; ask the user to. This shell carries agent session ses_42. If you are the user, run it as env -u VIBEST_SESSION_ID vibest project ls, or open a terminal that was not started from an agent." {
		t.Error(got)
	}
	if got := userOnlyRefusal("", "ses_42"); got != "Forbidden: an agent may not run vibest; ask the user to. This shell carries agent session ses_42. If you are the user, run it as env -u VIBEST_SESSION_ID vibest, or open a terminal that was not started from an agent." {
		t.Error(got)
	}
}
