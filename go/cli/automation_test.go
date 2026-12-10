package cli

import (
	"os"
	"path/filepath"
	"strings"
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
			o.every, o.toSession, o.toAgent = new("5m"), new("ses_1"), new("general")
		}, "Specify at most one of --to-session or --to-agent"},
		{func(o *automationCreateOptions) { o.every, o.code = new("5m"), new("gate.js") }, "Specify exactly one action: --prompt or --code"},
	}
	for _, c := range refusals {
		opts := base
		c.change(&opts)
		file := (*codeFile)(nil)
		if opts.code != nil {
			file = placeholderScript
		}
		if _, err := buildCreateInput(opts, file); err == nil || err.Error() != c.want {
			t.Errorf("got %v, want %q", err, c.want)
		}
	}

	valid := base
	valid.prompt = nil
	valid.sessionID = "ses_9"
	valid.eventServer, valid.event, valid.eventArgs = new("gh"), new("push"), new(`{"repo":"a/b"}`)
	valid.code, valid.args, valid.toAgent, valid.expires = new("gate.js"), new("[1,2]"), new("general"), new("in 1 hour")
	built, err := buildCreateInput(valid, &codeFile{content: "return { send: { prompt: 'hi' } };"})
	if err != nil {
		t.Fatal(err)
	}
	want := `{"name":"job","trigger":{"type":"event","server":"gh","event":"push","args":{"repo":"a/b"}},"action":{"type":"code","code":"return { send: { prompt: 'hi' } };","args":[1,2],"to":{"agent":"general"}},"sessionId":"ses_9","expires":"in 1 hour"}`
	if got := sock.JSON(built); got != want {
		t.Fatalf("got %s", got)
	}
}

func TestBuildUpdateInputSendsOnlyTheGivenFields(t *testing.T) {
	for _, opts := range []automationUpdateOptions{
		{},
		{every: new("5m"), cron: new("0 9 * * *")},
		{timeZone: new("UTC")},
	} {
		if _, err := buildUpdateInput(opts, nil); err == nil {
			t.Errorf("%+v: no error", opts)
		}
	}
	schedule, err := buildUpdateInput(automationUpdateOptions{cron: new("0 9 * * *"), timeZone: new("Europe/Berlin")}, nil)
	if got, want := sock.JSON(schedule), `{"trigger":{"type":"cron","cron":"0 9 * * *","tz":"Europe/Berlin"}}`; err != nil || got != want {
		t.Errorf("schedule %s %v", got, err)
	}
	script, err := buildUpdateInput(automationUpdateOptions{toAgent: new("general")}, &codeFile{content: "return null"})
	if got, want := sock.JSON(script), `{"code":"return null","to":{"agent":"general"}}`; err != nil || got != want {
		t.Errorf("script %s %v", got, err)
	}
}

func TestAutomationCreatePostsTheInputAndPrintsTheAutomation(t *testing.T) {
	h := newHarness(t, false)
	item := `{"id":"aut_1","name":"job","projectId":"prj_1","trigger":{"type":"every","every":"1h"},"tz":"UTC","action":{"type":"prompt","prompt":"hi"},"status":"active","runCount":0,"failures":0,"createdAt":1,"updatedAt":1}`
	out, req := h.configCall(t, []string{"automation", "create", "job", "--every", "1h", "--prompt", "hi", "--to-agent", "general"}, "200 OK", item)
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

func TestAutomationScriptMustBeInsideItsFolder(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	folder := filepath.Join(root, "projects", "prj_1", "sessions", "ses_1")
	outside := filepath.Join(root, "elsewhere.js")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	for path, body := range map[string]string{filepath.Join(folder, "gate.js"): "return 1", outside: "return 2"} {
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(outside, filepath.Join(folder, "link.js")); err != nil {
		t.Fatal(err)
	}

	if got := readCodeFile(filepath.Join(folder, "gate.js"), folder); got.err != nil || got.content != "return 1" {
		t.Fatalf("inside: %+v", got)
	}
	for _, path := range []string{outside, filepath.Join(folder, "link.js"), filepath.Join(folder, "..", "..", "..", "..", "elsewhere.js")} {
		got := readCodeFile(path, folder)
		if got.err == nil || !strings.Contains(got.err.Error(), "Put the script in "+folder) {
			t.Errorf("%s: %+v", path, got)
		}
	}

	t.Setenv("VIBEST_HOME", root)
	project, err := scriptFolder(nil, "", "prj_1")
	if want := filepath.Join(root, "projects", "prj_1"); err != nil || project != want {
		t.Fatalf("user folder %q %v", project, err)
	}
	if got := readCodeFile(filepath.Join(folder, "gate.js"), project); got.err != nil {
		t.Fatalf("user inside the project folder: %v", got.err)
	}
	if got := readCodeFile(outside, project); got.err == nil {
		t.Fatal("user outside the project folder was read")
	}
	if _, err := scriptFolder(nil, "", ""); err == nil {
		t.Fatal("no project gave a folder")
	}
}
