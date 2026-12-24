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
	if got := unknownSkillError("../core"); got != "UnknownSkill: no built-in skill \"../core\"; the skills are a2ui, attention, automation, brainstorm, bug-hunt, core, deep-research, delegate, mcp, pipeline, pull-request, swarm" {
		t.Error(got)
	}
}

func TestUpdateNoticeRespectsSuppressionAndVersionOrdering(t *testing.T) {
	ping := parsed(t, `{"version":"0.1.0","update":{"checked":1,"latest":"0.2.0","checking":false}}`).(*sock.Object)
	if got, ok := updateNoticeLine(ping, "0.1.0", false); !ok || got != "vibest 0.2.0 is available (current: 0.1.0); upgrade with: vibest upgrade" {
		t.Error(got)
	}
	for _, c := range []struct {
		current string
		session bool
	}{{"0.2.0", false}, {"0.1.0", true}} {
		if got, ok := updateNoticeLine(ping, c.current, c.session); ok {
			t.Errorf("%v: %s", c, got)
		}
	}
}

func TestBuildStatusValuePrintsThePingAndLoadAsTheServerAnswered(t *testing.T) {
	stopped := buildStatusValue("0.1.0", []any{"/usr/local/bin/vibest"}, nil, nil)
	if got := sock.JSON(stopped); got != `{"client":{"version":"0.1.0","command":["/usr/local/bin/vibest"]},"server":null,"load":null}` {
		t.Error(got)
	}
	ping := `{"protocol":20,"version":"0.1.0","kind":"mac-mini","runtimes":[{"kind":"hc","status":"online"}],"update":{"checked":null,"latest":null,"checking":false},"pid":123,"instance":"ins_1","command":["/usr/local/bin/vibest"],"startedAt":1000}`
	load := `{"sampledAt":2000,"cpu":{"count":8,"utilization":0.25},"memory":{"total":1000,"available":500},"executions":{"working":1}}`
	running := buildStatusValue("0.1.0", []any{"/usr/local/bin/vibest"}, parsed(t, ping).(*sock.Object), parsed(t, load))
	want := `{"client":{"version":"0.1.0","command":["/usr/local/bin/vibest"]},"server":` + ping + `,"load":` + load + `}`
	if got := sock.JSON(running); got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
}
