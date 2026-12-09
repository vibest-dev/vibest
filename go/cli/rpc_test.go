package cli

import (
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
	for _, want := range []string{"0.0.1", "vibest update"} {
		if !strings.HasPrefix(r426, "IncompatibleServer: ") || !strings.Contains(r426, want) {
			t.Errorf("426: %s", r426)
		}
	}
	r409 := incompatibleServerFromBody(missing, objectOf(t, `{"_tag":"ProtocolRejected","protocol":999,"version":"9.9.9","message":"mismatch","action":"vibest update","method":"session.send","callerProtocol":"20"}`))
	for _, want := range []string{"9.9.9", "protocol 999", "vibest update"} {
		if !strings.HasPrefix(r409, "IncompatibleServer: ") || !strings.Contains(r409, want) {
			t.Errorf("409: %s", r409)
		}
	}
}

func TestClassifyResponseFormatsDirectAndComputedTaggedErrors(t *testing.T) {
	t.Setenv("VIBEST_HOME", t.TempDir())
	cases := []struct {
		status int
		body   string
		want   string
	}{
		{404, `{"_tag":"SessionNotFound","sessionId":"ses_1","message":"no session ses_1"}`, "SessionNotFound: no session ses_1"},
		{422, `{"_tag":"NotInRepository","path":"/tmp/plain"}`, "NotInRepository: /tmp/plain is not inside a git repository"},
		{409, `{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"]}`, "AmbiguousSession: ses_a matches ses_a1, ses_a2; retry with more characters of the session id"},
		{404, `{"_tag":"MachineNotFound","machine":"box","machines":[],"message":"unknown machine \"box\"; none is added (vibest machine add)"}`, "MachineNotFound: unknown machine \"box\"; none is added (vibest machine add)"},
		{404, `{"_tag":"MachineNotFound","machine":"box","machines":["mini","studio"],"message":"unknown machine \"box\"; machines: mini, studio"}`, "MachineNotFound: unknown machine \"box\"; machines: mini, studio"},
		{404, `{"_tag":"IssueNotFound","ref":"I-9"}`, "IssueNotFound: no issue I-9 in this project"},
		{409, `{"_tag":"AmbiguousIssue","prefix":"iss_a","matches":["iss_a1","iss_a2"]}`, "AmbiguousIssue: iss_a matches iss_a1, iss_a2; retry with more characters of the issue id"},
		{404, `{"_tag":"AttentionNotFound","ref":"att_1"}`, "AttentionNotFound: no attention item att_1 in this project"},
		{409, `{"_tag":"AmbiguousAttention","prefix":"att_a","matches":["att_a1","att_a2"]}`, "AmbiguousAttention: att_a matches att_a1, att_a2; retry with more characters of the attention id"},
		{404, `{"_tag":"ProjectNotFound","project":"/tmp/missing"}`, "ProjectNotFound: no project /tmp/missing on this machine; run vibest in its folder to start one"},
		{503, `{"_tag":"ServerStopping","method":"session.send"}`, "ServerStopping: vibestd is stopping to be replaced; session.send was not run and nothing was recorded. Run it again once vibestd is back (vibest server status)"},
		{422, `{"_tag":"NoCallingSession"}`, "NoCallingSession: vibest run is run by an agent in a session; to start working, run vibest in a terminal"},
		{400, `{"_tag":"FutureError","code":123}`, "FutureError"},
		{500, `{"message":"internal boom"}`, "HTTP 500: internal boom"},
		{502, "bad gateway\n", "HTTP 502: bad gateway"},
		{500, "", "HTTP 500"},
	}
	for _, c := range cases {
		if got := rawErrorLine(api.ApiErrorFromResponse(c.status, []byte(c.body))); got != c.want {
			t.Errorf("%d %s: got %q want %q", c.status, c.body, got, c.want)
		}
	}
}
