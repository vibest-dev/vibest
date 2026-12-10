package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

func TestBuildCreateInputValidatesTriggersTargetsAndActions(t *testing.T) {
	base := automationCreateOptions{name: "job", prompt: new("ping")}
	refusals := []struct {
		change func(*automationCreateOptions)
		want   string
	}{
		{func(*automationCreateOptions) {}, "Specify exactly one trigger: --at, --every, --cron, or --event-server + --event"},
		{func(o *automationCreateOptions) { o.eventServer = new("gh") }, "Event trigger requires both --event-server and --event"},
		{func(o *automationCreateOptions) {
			o.every, o.sendTo, o.runAgent = new("5m"), new("ses_1"), new("general")
		}, "Specify at most one target: --send-to or --run-agent"},
		{func(o *automationCreateOptions) { o.every, o.codeFile = new("5m"), new("gate.js") }, "Specify exactly one of -- <prompt> or --code-file <file name>"},
		{func(o *automationCreateOptions) { o.every, o.codeArgs = new("5m"), new("1") }, "--code-args goes with --code-file"},
	}
	for _, c := range refusals {
		opts := base
		c.change(&opts)
		if _, err := buildCreateInput(opts); err == nil || err.Error() != c.want {
			t.Errorf("got %v, want %q", err, c.want)
		}
	}

	valid := base
	valid.prompt = nil
	valid.eventServer, valid.event, valid.eventArgs = new("gh"), new("push"), new(`{"repo":"a/b"}`)
	valid.codeFile, valid.codeArgs, valid.runAgent, valid.expires = new("gate.js"), new("[1,2]"), new("general"), new("in 1 hour")
	built, err := buildCreateInput(valid)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"name":"job","trigger":{"type":"event","server":"gh","event":"push","args":{"repo":"a/b"}},"action":{"type":"code","codeFile":"gate.js","codeArgs":[1,2]},"target":{"type":"run","agent":"general"},"expiresAt":"in 1 hour"}`
	if got := sock.JSON(built); got != want {
		t.Fatalf("got %s", got)
	}
}

func TestBuildUpdateInputSendsOnlyTheGivenFields(t *testing.T) {
	for _, opts := range []automationUpdateOptions{
		{every: new("5m"), cron: new("0 9 * * *")},
		{timeZone: new("UTC")},
	} {
		if _, err := buildUpdateInput(opts); err == nil {
			t.Errorf("%+v: no error", opts)
		}
	}
	schedule, err := buildUpdateInput(automationUpdateOptions{cron: new("0 9 * * *"), timeZone: new("Europe/Berlin")})
	if got, want := sock.JSON(schedule), `{"trigger":{"type":"cron","cron":"0 9 * * *","timeZone":"Europe/Berlin"}}`; err != nil || got != want {
		t.Errorf("schedule %s %v", got, err)
	}
	code, err := buildUpdateInput(automationUpdateOptions{runAgent: new("general"), codeFile: new("gate.js"), codeArgs: new(`{"n":1}`)})
	if got, want := sock.JSON(code), `{"codeFile":"gate.js","codeArgs":{"n":1},"target":{"type":"run","agent":"general"}}`; err != nil || got != want {
		t.Errorf("code %s %v", got, err)
	}
}

func TestAutomationCreatePostsTheInputAndPrintsTheAutomation(t *testing.T) {
	h := newHarness(t, false)
	item := `{"automationId":"aut_1","name":"job","projectId":"prj_1","actor":{"type":"user"},"trigger":{"type":"every","every":"1h"},"timeZone":"UTC","action":{"type":"prompt","prompt":"hi"},"status":"active","runCount":0,"failures":0,"createdAt":1,"updatedAt":1}`
	out, req := h.configCall(t, []string{"automation", "create", "job", "--every", "1h", "--run-agent", "general", "--", "hi"}, "200 OK", item)
	configWant(t, out, 0, item+"\n", "")
	if req.Method != "POST" || req.Route != "/api/automation" {
		t.Fatalf("request %+v", req)
	}
	if configField(t, req.Body, "name") != "job" || configField(t, req.Body, "trigger", "type") != "every" ||
		configField(t, req.Body, "action", "prompt") != "hi" || configField(t, req.Body, "target", "agent") != "general" {
		t.Fatalf("body %s", req.Body)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}
