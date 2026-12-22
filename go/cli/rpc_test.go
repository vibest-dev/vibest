package cli

import (
	"errors"
	"regexp"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func objectOf(t *testing.T, text string) *sock.Object {
	t.Helper()
	value, err := sock.ParseJSON([]byte(text))
	if err != nil {
		t.Fatal(err)
	}
	return value.(*sock.Object)
}

func TestClassifyResponseReportsIncompatibleServerOn426And409ProtocolRejected(t *testing.T) {
	missing := "/tmp/vibest-nonexistent-protocol-test.sock"
	r426 := incompatibleServerFromBody(missing, objectOf(t, `{"protocol":1,"version":"0.0.1","message":"upgrade"}`))
	for _, want := range []string{"0.0.1", "vibest upgrade"} {
		if !strings.HasPrefix(r426, "IncompatibleServer: ") || !strings.Contains(r426, want) {
			t.Errorf("426: %s", r426)
		}
	}
	r409 := incompatibleServerFromBody(missing, objectOf(t, `{"_tag":"ProtocolRejected","protocol":999,"version":"9.9.9","message":"mismatch","action":"vibest upgrade","method":"session.send","callerProtocol":"20"}`))
	for _, want := range []string{"9.9.9", "protocol 999", "vibest upgrade"} {
		if !strings.HasPrefix(r409, "IncompatibleServer: ") || !strings.Contains(r409, want) {
			t.Errorf("409: %s", r409)
		}
	}
}

func TestSharedConnectionErrorsStartWithACapitalAfterTheTag(t *testing.T) {
	capital := regexp.MustCompile("^[A-Za-z]+: [A-Z][a-z]* ")
	protocol := float64(sock.ProtocolNumber())
	for _, line := range []string{
		timedOut,
		serverSilent("/tmp/vibest.sock"),
		transportFailure(errors.New("EOF")),
		formatIncompatibleServer("/tmp/vibest.sock", api.PingResult{Version: "0.0.1", Protocol: new(api.Float(protocol - 1))}),
		formatIncompatibleServer("/tmp/vibest.sock", api.PingResult{Version: "9.9.9", Protocol: new(api.Float(protocol + 1))}),
		formatIncompatibleServer("/tmp/vibest.sock", api.PingResult{Version: "9.9.9"}),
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
