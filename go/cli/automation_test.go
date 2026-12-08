package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

func TestBuildCreateInputValidatesTriggersTargetsAndActions(t *testing.T) {
	base := automationCreateOptions{name: "job", directory: "/repo", prompt: new("ping")}
	refusals := []struct {
		change func(*automationCreateOptions)
		want   string
	}{
		{func(*automationCreateOptions) {}, "Specify exactly one trigger: --at, --every, --cron, or --event-server + --event"},
		{func(o *automationCreateOptions) { o.eventServer = new("gh") }, "Event trigger requires both --event-server and --event"},
		{func(o *automationCreateOptions) {
			o.every, o.session, o.agent = new("5m"), new("ses_1"), new("general")
		}, "Specify at most one of --session or --agent"},
		{func(o *automationCreateOptions) { o.every, o.code = new("5m"), new("return null;") }, "Specify exactly one action: --prompt or --code / --code-file"},
	}
	for _, c := range refusals {
		opts := base
		c.change(&opts)
		if _, err := buildCreateInput(opts, nil); err == nil || err.Error() != c.want {
			t.Errorf("got %v, want %q", err, c.want)
		}
	}

	valid := base
	valid.prompt = nil
	valid.sessionID = "ses_9"
	valid.eventServer, valid.event, valid.eventArgs = new("gh"), new("push"), new(`{"repo":"a/b"}`)
	valid.code, valid.args, valid.agent, valid.expires = new("return { send: { prompt: 'hi' } };"), new("[1,2]"), new("general"), new("in 1 hour")
	built, err := buildCreateInput(valid, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"name":"job","trigger":{"type":"event","server":"gh","event":"push","args":{"repo":"a/b"}},"action":{"type":"code","code":"return { send: { prompt: 'hi' } };","args":[1,2],"to":{"agent":"general"}},"directory":"/repo","sessionId":"ses_9","expires":"in 1 hour"}`
	if got := sock.JSON(built); got != want {
		t.Fatalf("got %s", got)
	}
}

func TestBuildUpdateInputSendsOnlyTheGivenFields(t *testing.T) {
	for _, opts := range []automationUpdateOptions{
		{},
		{every: new("5m"), cron: new("0 9 * * *")},
		{tz: new("UTC")},
	} {
		if _, err := buildUpdateInput(opts, nil); err == nil {
			t.Errorf("%+v: no error", opts)
		}
	}
	schedule, err := buildUpdateInput(automationUpdateOptions{cron: new("0 9 * * *"), tz: new("Europe/Berlin")}, nil)
	if got, want := sock.JSON(schedule), `{"trigger":{"type":"cron","cron":"0 9 * * *","tz":"Europe/Berlin"}}`; err != nil || got != want {
		t.Errorf("schedule %s %v", got, err)
	}
	script, err := buildUpdateInput(automationUpdateOptions{agent: new("general")}, &codeFile{content: "return null"})
	if got, want := sock.JSON(script), `{"code":"return null","to":{"agent":"general"}}`; err != nil || got != want {
		t.Errorf("script %s %v", got, err)
	}
}

func TestAutomationCreatePostsTheInputAndPrintsTheAutomation(t *testing.T) {
	h := newHarness(t, false)
	item := `{"id":"aut_1","name":"job","projectId":"prj_1","directory":"/tmp","trigger":{"type":"every","every":"1h"},"tz":"UTC","action":{"type":"prompt","prompt":"hi"},"status":"active","runCount":0,"failures":0,"createdAt":1,"updatedAt":1}`
	out, req := h.configCall(t, []string{"automation", "create", "job", "--every", "1h", "--prompt", "hi", "--agent", "general"}, "200 OK", item)
	configWant(t, out, 0, item+"\n", "")
	if req.Method != "POST" || req.Route != "/api/automation" {
		t.Fatalf("request %+v", req)
	}
	if configField(t, req.Body, "name") != "job" || configField(t, req.Body, "trigger", "type") != "every" ||
		configField(t, req.Body, "action", "type") != "prompt" || configField(t, req.Body, "action", "to", "agent") != "general" {
		t.Fatalf("body %s", req.Body)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}
