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
	ctx := CallerContext{Cwd: "/tmp/my repo", ProjectID: "prj_1", Harness: "claude", Runtime: "herdr", Process: "42"}
	headers := ctx.headers()
	want := map[string]string{"vibest-protocol": sock.Protocol, "vibest-caller": "cli", "vibest-project-id": "prj_1"}
	for _, name := range []string{"vibest-protocol", "vibest-caller", "vibest-repository", "vibest-session-id", "vibest-project-id", "vibest-cwd", "vibest-harness", "vibest-runtime", "vibest-process"} {
		got, present := headers.Get(name)
		if got != want[name] || present != (want[name] != "") {
			t.Errorf("%s: got %q present=%v", name, got, present)
		}
	}
}

func TestSessionCallerEmitsFullSessionIdentityHeaders(t *testing.T) {
	ctx := CallerContext{Cwd: "/tmp/my repo/中文", SessionID: "ses_abc", ProjectID: "prj_123", Harness: "pi", Runtime: "hc", Process: "99"}
	headers := ctx.headers()
	for name, want := range map[string]string{
		"vibest-caller":     "session",
		"vibest-session-id": "ses_abc",
		"vibest-project-id": "prj_123",
		"vibest-harness":    "pi",
		"vibest-runtime":    "hc",
		"vibest-process":    "99",
		"vibest-cwd":        "/tmp/my repo/中文",
		"vibest-repository": "",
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
