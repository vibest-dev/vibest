package cli

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

func TestAutomationEmptyPromptPrintsUsageAndExits2Once(t *testing.T) {
	env := isolatedEnv(t)
	cases := []struct {
		argv  []string
		stdin []byte
	}{
		{[]string{"automation", "create", "job", "--every", "1h", "--", ""}, nil},
		{[]string{"automation", "update", "aut_1", "--", ""}, nil},
		{[]string{"automation", "create", "job", "--every", "1h", "--", "-"}, []byte{}},
		{[]string{"automation", "update", "aut_1", "--", "-"}, []byte{}},
	}
	for _, c := range cases {
		t.Run(strings.Join(c.argv, " "), func(t *testing.T) {
			got := invocation{bin: vibestBin, args: c.argv, env: env, stdin: c.stdin}.run(t)
			if got.Code != 2 || got.Stdout != "" || strings.Count(got.Stderr, "InvalidInput: the prompt is empty") != 1 || strings.Count(got.Stderr, "\nUsage:\n") != 1 {
				t.Fatalf("%+v", got)
			}
		})
	}
}

func TestAutomationStdinReadFailureExits1Once(t *testing.T) {
	file, err := os.OpenFile(filepath.Join(t.TempDir(), "in"), os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = file.Close() })
	cmd := exec.Command(vibestBin, "automation", "create", "job", "--every", "1h", "--", "-")
	cmd.Env = isolatedEnv(t)
	cmd.Stdin = file
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	err = cmd.Run()
	var exit *exec.ExitError
	if err != nil && !errors.As(err, &exit) {
		t.Fatal(err)
	}
	got := stderr.String()
	if cmd.ProcessState.ExitCode() != 1 || stdout.Len() != 0 || strings.Count(got, "StdinReadFailed:") != 1 || strings.Contains(got, "Usage:") {
		t.Fatalf("code %d stdout %q stderr %q", cmd.ProcessState.ExitCode(), stdout.String(), got)
	}
}

func TestBuildCreateInputValidatesTriggersTargetsAndActions(t *testing.T) {
	base := automationCreateOptions{name: "job", prompt: new("ping")}
	refusals := []struct {
		change func(*automationCreateOptions)
		want   string
	}{
		{func(*automationCreateOptions) {}, "Specify exactly one trigger: --at, --every, --cron, or --event-server + --event"},
		{func(o *automationCreateOptions) { o.eventServer = new("gh") }, "Event trigger requires both --event-server and --event"},
		{func(o *automationCreateOptions) { o.every, o.codeFile = new("5m"), new("gate.js") }, "Specify exactly one of -- <prompt> or --code-file <file name>"},
		{func(o *automationCreateOptions) { o.every, o.codeArgs = new("5m"), new("1") }, "--code-args goes with --code-file"},
		{func(o *automationCreateOptions) { o.every, o.session = new("5m"), new("same") }, "--session same needs --agent: write --agent <agent> --session same"},
		{func(o *automationCreateOptions) { o.every, o.session = new("5m"), new("new") }, "--session new needs --agent: write --agent <agent> --session new"},
		{func(o *automationCreateOptions) {
			o.every, o.agent, o.session = new("5m"), new("general"), new("ses_1")
		}, "--session ses_1 names a session that exists: write it without --agent"},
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
	valid.codeFile, valid.codeArgs, valid.agent, valid.expires = new("gate.js"), new("[1,2]"), new("general"), new("in 1 hour")
	built, err := buildCreateInput(valid)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"name":"job","trigger":{"type":"event","server":"gh","event":"push","args":{"repo":"a/b"}},"action":{"type":"code","codeFile":"gate.js","codeArgs":[1,2]},"target":{"type":"run","agent":"general","session":"same"},"expiresAt":"in 1 hour"}`
	if got := sock.JSON(built); got != want {
		t.Fatalf("got %s", got)
	}

	fresh := valid
	fresh.session = new("new")
	builtFresh, err := buildCreateInput(fresh)
	if err != nil {
		t.Fatal(err)
	}
	wantFresh := `{"name":"job","trigger":{"type":"event","server":"gh","event":"push","args":{"repo":"a/b"}},"action":{"type":"code","codeFile":"gate.js","codeArgs":[1,2]},"target":{"type":"run","agent":"general","session":"new"},"expiresAt":"in 1 hour"}`
	if got := sock.JSON(builtFresh); got != wantFresh {
		t.Fatalf("got %s", got)
	}

	send := base
	send.every, send.session = new("5m"), new("ses_1")
	builtSend, err := buildCreateInput(send)
	if err != nil {
		t.Fatal(err)
	}
	wantSend := `{"name":"job","trigger":{"type":"every","every":"5m"},"action":{"type":"prompt","prompt":"ping"},"target":{"type":"send","sessionId":"ses_1"}}`
	if got := sock.JSON(builtSend); got != wantSend {
		t.Fatalf("got %s", got)
	}
}

func TestBuildUpdateInputSendsOnlyTheGivenFields(t *testing.T) {
	for _, opts := range []automationUpdateOptions{
		{timeZone: new("UTC")},
		{session: new("same")},
		{agent: new("general"), session: new("ses_1")},
	} {
		if _, err := buildUpdateInput(opts); err == nil {
			t.Errorf("%+v: no error", opts)
		}
	}
	schedule, err := buildUpdateInput(automationUpdateOptions{cron: new("0 9 * * *"), timeZone: new("Europe/Berlin")})
	if got, want := sock.JSON(schedule), `{"trigger":{"type":"cron","cron":"0 9 * * *","timeZone":"Europe/Berlin"}}`; err != nil || got != want {
		t.Errorf("schedule %s %v", got, err)
	}
	code, err := buildUpdateInput(automationUpdateOptions{agent: new("general"), codeFile: new("gate.js"), codeArgs: new(`{"n":1}`)})
	if got, want := sock.JSON(code), `{"codeFile":"gate.js","codeArgs":{"n":1},"target":{"type":"run","agent":"general","session":"same"}}`; err != nil || got != want {
		t.Errorf("code %s %v", got, err)
	}
	fresh, err := buildUpdateInput(automationUpdateOptions{agent: new("general"), session: new("new")})
	if got, want := sock.JSON(fresh), `{"target":{"type":"run","agent":"general","session":"new"}}`; err != nil || got != want {
		t.Errorf("fresh %s %v", got, err)
	}
}

func TestAutomationCreatePostsTheInputAndPrintsTheAutomation(t *testing.T) {
	h := newHarness(t, false)
	item := `{"automationId":"aut_1","name":"job","projectId":"prj_1","actor":{"type":"user"},"trigger":{"type":"every","every":"1h"},"timeZone":"UTC","action":{"type":"prompt","prompt":"hi"},"status":"active","runCount":0,"failures":0,"createdAt":1,"updatedAt":1}`
	out, req := h.configCall(t, []string{"automation", "create", "job", "--every", "1h", "--agent", "general", "--", "hi"}, "200 OK", item)
	configWant(t, out, 0, item+"\n", "")
	if req.Method != "POST" || req.Route != "/api/automation" {
		t.Fatalf("request %+v", req)
	}
	if configField(t, req.Body, "name") != "job" || configField(t, req.Body, "trigger", "type") != "every" ||
		configField(t, req.Body, "action", "prompt") != "hi" || configField(t, req.Body, "target", "agent") != "general" ||
		configField(t, req.Body, "target", "session") != "same" {
		t.Fatalf("body %s", req.Body)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}
