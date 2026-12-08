package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

func parsed(t *testing.T, text string) any {
	t.Helper()
	value, err := sock.ParseJSON([]byte(text))
	if err != nil {
		t.Fatal(err)
	}
	return value
}

func TestTitledMovesNameToFirstTitleFieldPreservingRemainingKeyOrder(t *testing.T) {
	got, ok := titled(parsed(t, `{"id":"ses_1","name":"Task title","agent":"general","nested":{"z":1,"a":2}}`))
	if !ok || sock.JSON(got) != `{"title":"Task title","id":"ses_1","agent":"general","nested":{"z":1,"a":2}}` {
		t.Errorf("%v %s", ok, sock.JSON(got))
	}
	if _, ok := titled(parsed(t, `{"id":"ses_1"}`)); ok {
		t.Error("no name")
	}
	if _, ok := titled(parsed(t, `["not-an-object"]`)); ok {
		t.Error("array")
	}
}

func TestParsesSafeIntegersLikeJavascriptNumbers(t *testing.T) {
	for text, want := range map[string]int64{"0": 0, "-5": -5, "+42": 42, "10.0": 10, "1e3": 1000, "9007199254740991": 9007199254740991, "-9007199254740991": -9007199254740991} {
		if got, err := integer(text); err != nil || got != want {
			t.Errorf("%s: %d %v", text, got, err)
		}
	}
	for _, text := range []string{"9007199254740992", "-9007199254740992", "1.5", "1e309"} {
		if _, err := integer(text); err == nil || err.Error() != "Expected an integer" {
			t.Errorf("%s: %v", text, err)
		}
	}
	for _, text := range []string{"1.", "abc", "", "0x10"} {
		if _, err := integer(text); err == nil || err.Error() != "Expected a string representing a finite number" {
			t.Errorf("%s: %v", text, err)
		}
	}
}

func TestTransformHarnessAndAgentListsMatchTypescriptJSON(t *testing.T) {
	data, ok := harnessData(parsed(t, `{"data":[{"id":"pi","binary":"pi","status":{"type":"missing","message":"pi is not on PATH"},"listing":{"type":"pending"}}]}`))
	if !ok || sock.JSON(data) != `[{"id":"pi","binary":"pi","status":{"type":"missing","message":"pi is not on PATH"},"listing":{"type":"pending"}}]` {
		t.Errorf("harnesses: %s", sock.JSON(data))
	}
	agents, ok := transformAgentList(parsed(t, `{"agents":[{"id":"general","description":"Does work","plugin":"builtin","harness":"claude","provider":null,"model":null,"mcpServers":null,"warnings":null,"system":"SECRET PROMPT"}],"invalid":[{"id":null,"source":"/bad.md","error":"missing id","plugin":"vibest.agent-files"},{"id":"broken","source":"/x.md","error":"boom","plugin":"vibest.agent-files"}]}`))
	if !ok || sock.JSON(agents) != `{"agents":[{"id":"general","description":"Does work","plugin":"builtin","harness":"claude"}],"invalid":[{"source":"/bad.md","error":"missing id","plugin":"vibest.agent-files"},{"id":"broken","source":"/x.md","error":"boom","plugin":"vibest.agent-files"}]}` {
		t.Errorf("agents: %s", sock.JSON(agents))
	}
}

func TestFindSkillRejectsTraversalAndInvalidNames(t *testing.T) {
	if _, ok := findSkill("core"); !ok {
		t.Error("core")
	}
	for _, name := range []string{"../core", "", "-core", "nonexistent"} {
		if _, ok := findSkill(name); ok {
			t.Errorf("%q found", name)
		}
	}
}

func TestUnknownSkillErrorMatchesTypescriptFormat(t *testing.T) {
	if got := unknownSkillError("../core"); got != "UnknownSkill: no built-in skill \"../core\"; the skills are core, delegate, mcp, pipeline" {
		t.Error(got)
	}
}

func TestUpdateNoticeRespectsSuppressionAndVersionOrdering(t *testing.T) {
	ping := parsed(t, `{"version":"0.1.0","update":{"checked":1,"latest":"0.2.0","checking":false}}`).(*sock.Object)
	if got, ok := updateNoticeLine(ping, "0.1.0", false, false); !ok || got != "vibest 0.2.0 is available (current: 0.1.0); update with: vibest update" {
		t.Error(got)
	}
	for _, c := range []struct {
		current          string
		session, noCheck bool
	}{{"0.2.0", false, false}, {"0.1.0", true, false}, {"0.1.0", false, true}} {
		if got, ok := updateNoticeLine(ping, c.current, c.session, c.noCheck); ok {
			t.Errorf("%v: %s", c, got)
		}
	}
}

func TestBuildStatusValuePreservesExactFieldOrderForStoppedAndRunning(t *testing.T) {
	socket := "/tmp/vb/vibest.sock"
	stopped := buildStatusValue(socket, "0.1.0", []any{"/usr/local/bin/vibest"}, nil, nil, nil)
	if got := sock.JSON(stopped); got != `{"client":{"version":"0.1.0","command":["/usr/local/bin/vibest"]},"server":{"status":"not running","socket":"/tmp/vb/vibest.sock"},"runtimes":null}` {
		t.Error(got)
	}
	ping := parsed(t, `{"protocol":20,"version":"0.1.0","machineKind":"mac-mini","runtimes":[{"kind":"hc","status":"online"}],"update":{"checked":null,"latest":null,"checking":false},"pid":123,"instance":"ins_1","command":["/usr/local/bin/vibest"],"startedAt":1000}`).(*sock.Object)
	load := parsed(t, `{"sampledAt":2000,"cpu":{"count":8,"utilization":0.25},"memory":{"total":1000,"available":500},"executions":{"working":1}}`)
	running := buildStatusValue(socket, "0.1.0", []any{"/usr/local/bin/vibest"}, ping, parsed(t, "123"), load)
	want := `{"client":{"version":"0.1.0","command":["/usr/local/bin/vibest"]},"server":{"status":"running","pid":123,"instance":"ins_1","command":["/usr/local/bin/vibest"],"startedAt":1000,"version":"0.1.0","sameVersion":true,"protocol":20,"machineKind":"mac-mini","update":{"checked":null,"latest":null,"checking":false},"socket":"/tmp/vb/vibest.sock","recordedPid":123,"load":{"sampledAt":2000,"cpu":{"count":8,"utilization":0.25},"memory":{"total":1000,"available":500},"executions":{"working":1}}},"runtimes":[{"kind":"hc","status":"online"}]}`
	if got := sock.JSON(running); got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
}
