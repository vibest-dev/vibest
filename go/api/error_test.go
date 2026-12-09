package api

import (
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

func TestHTTP426WithTaggedBodyIsProtocolRejected(t *testing.T) {
	err := ApiErrorFromResponse(426, []byte(`{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"upgrade required","action":"vibest update","method":"session.list","callerProtocol":"20"}`))
	status, _ := err.StatusCode()
	if err.Kind != ErrTagged || status != 426 || !err.IsProtocolRejected() {
		t.Fatalf("%+v", err)
	}
	if !ApiErrorFromResponse(426, []byte(`{"_tag":"Upgrade","message":"old"}`)).IsProtocolRejected() {
		t.Fatal("other tag")
	}
	if !ApiErrorFromResponse(426, []byte("upgrade required")).IsProtocolRejected() {
		t.Fatal("plain 426")
	}
}

func TestFormatsDomainTaggedErrors(t *testing.T) {
	cases := []struct {
		status int
		body   string
		want   string
	}{
		{403, `{"_tag":"SessionRefused","plugin":"vibest.guard","reason":"branch locked"}`, "SessionRefused: refused by vibest.guard: branch locked"},
		{503, `{"_tag":"PluginsNotActive","plugins":[]}`, "PluginsNotActive: plugins still loading"},
		{503, `{"_tag":"PluginsNotActive","plugins":["vibest.claude","vibest.pi"]}`, "PluginsNotActive: plugins still loading: vibest.claude, vibest.pi"},
		{422, `{"_tag":"NoCallingSession"}`, "NoCallingSession: vibest run is run by an agent in a session; to start working, run vibest in a terminal"},
		{404, `{"_tag":"AgentNotFound","agent":"ops","known":[{"id":"general","description":"does work"},{"id":"reviewer","description":"reviews"}]}`, "AgentNotFound: no agent definition ops; registered: general (does work); reviewer (reviews)"},
		{404, `{"_tag":"AgentNotFound","agent":"ops","known":[]}`, "AgentNotFound: no agent definition ops; registered: none"},
		{404, `{"_tag":"AgentNotFound","agent":"ops","known":[],"invalid":"missing frontmatter"}`, "AgentNotFound: agent definition ops is invalid: missing frontmatter"},
		{422, `{"_tag":"NoHarnessChosen","runnable":[]}`, "NoHarnessChosen: no harness to inherit: name one, for example `vibest run claude -- <prompt>`"},
		{422, `{"_tag":"NoHarnessChosen","runnable":["claude","pi"]}`, "NoHarnessChosen: no harness to inherit: name one, for example `vibest run claude -- <prompt>`; this machine can run: claude, pi"},
		{409, `{"_tag":"AlreadyAdded","machine":"mini","id":"123456789abcdef0"}`, "AlreadyAdded: this is the vibestd already added as mini (12345678); use that name"},
		{422, `{"_tag":"PromptTooLarge","bytes":2000000}`, "PromptTooLarge: the prompt is 2000000 bytes; another machine takes at most 1048576 bytes (1 MiB)"},
		{409, `{"_tag":"WrongInstance","expected":"a"}`, "WrongInstance: vibestd instance unknown answers, not a; nothing was stopped"},
		{500, "<html>x</html", "HTTP 500: <html>x</html"},
		{502, "", "HTTP 502"},
	}
	for _, c := range cases {
		if got := ApiErrorFromResponse(c.status, []byte(c.body)).Error(); got != c.want {
			t.Errorf("%s:\n got %s\nwant %s", c.body, got, c.want)
		}
	}
}

func TestHeaderValuesCarryUTF8AndRefuseControlCharacters(t *testing.T) {
	caller := SessionHeaders("ses_1", nil)
	caller.Directory = new("/tmp/中文")
	headers, err := caller.HeaderList()
	if err != nil {
		t.Fatal(err)
	}
	if value, _ := headers.Get(sock.HeaderDirectory); value != "/tmp/中文" {
		t.Fatalf("cwd %q", value)
	}
	caller.Directory = new("/tmp/a\x1bb")
	_, err = caller.HeaderList()
	if err == nil || err.Error() != "invalid HTTP header \"vibest-directory\" = \"/tmp/a\\u{1b}b\"" {
		t.Fatalf("got %v", err)
	}
}

func TestBuildURLPercentEncodesPathAndQuery(t *testing.T) {
	client := Unix("/nowhere")
	cases := map[string]string{
		"/api/a b\"<>{}|^`é?q=a b\"<>'é#frag": "http://vibest/api/a%20b%22%3C%3E%7B%7D|%5E%60%C3%A9?q=a%20b%22%3C%3E%27%C3%A9",
		"/api/call2?pre=1":                    "http://vibest/api/call2?pre=1",
	}
	for path, want := range cases {
		if got := client.BuildURL(path, nil); got != want {
			t.Errorf("%s: %s", path, got)
		}
	}
	if got := client.BuildURL("/api/call", [][2]string{{"x", "a&b=c/é ~*"}}); got != "http://vibest/api/call?x=a%26b%3Dc%2F%C3%A9+%7E*" {
		t.Errorf("query: %s", got)
	}
}
