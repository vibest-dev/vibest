package cli

import (
	"errors"
	"regexp"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
)

func TestSharedConnectionErrorsStartWithACapitalAfterTheTag(t *testing.T) {
	capital := regexp.MustCompile("^[A-Za-z]+: [A-Z][a-z]* ")
	for _, line := range []string{
		timedOut,
		serverSilent("/tmp/vibest.sock"),
		transportFailure(errors.New("EOF")),
	} {
		if !capital.MatchString(line) || strings.Contains(line, ". vibest") {
			t.Errorf("%s", line)
		}
	}
}

func TestClassifyResponseRendersTaggedRepliesAsSentAndUntaggedByStatus(t *testing.T) {
	useVibestHome(t, t.TempDir())
	cases := []struct {
		status int
		body   string
		want   string
	}{
		{404, `{"_tag":"SessionNotFound","sessionId":"ses_1","message":"no session ses_1"}`, "SessionNotFound: no session ses_1"},
		{404, `{"_tag":"EnvironmentNotFound","environmentId":"00000000-0000-4000-8000-000000000002","known":[],"message":"unknown environment 00000000-0000-4000-8000-000000000002; none added"}`, "EnvironmentNotFound: unknown environment 00000000-0000-4000-8000-000000000002; none added"},
		{404, `{"_tag":"EnvironmentNotFound","environmentId":"00000000-0000-4000-8000-000000000002","known":["00000000-0000-4000-8000-000000000001"],"message":"unknown environment 00000000-0000-4000-8000-000000000002; known: 00000000-0000-4000-8000-000000000001"}`, "EnvironmentNotFound: unknown environment 00000000-0000-4000-8000-000000000002; known: 00000000-0000-4000-8000-000000000001"},
		{400, `{"_tag":"FutureError","code":123}`, "FutureError"},
		{500, `{"message":"internal boom"}`, "HttpError: HTTP 500: internal boom"},
		{502, "bad gateway\n", "HttpError: HTTP 502: bad gateway"},
		{500, "", "HttpError: HTTP 500"},
	}
	for _, c := range cases {
		if got := rawErrorLine(api.ApiErrorFromResponse(c.status, []byte(c.body))); got != c.want {
			t.Errorf("%d %s: got %q want %q", c.status, c.body, got, c.want)
		}
	}
}
