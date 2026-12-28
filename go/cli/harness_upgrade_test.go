package cli

import (
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
)

type upgradeWorld struct {
	mu       sync.Mutex
	ran      []upgradeStep
	upgraded map[string]bool
	before   map[string]string
	after    map[string]string
	code     map[string]int
}

const harnessListing = `"status":{"type":"available"},"listing":{"type":"listed","listedAt":1}`

func (w *upgradeWorld) info(id string) (string, string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	switch id {
	case "gone":
		return "200 OK", `{"harnessId":"gone","binary":"gone","status":{"type":"missing","message":"gone is not on PATH"},"listing":{"type":"pending"}}`
	case "odd":
		return "200 OK", `{"harnessId":"odd","binary":"odd","version":"1.0.0",` + harnessListing + `,"upgrade":{"type":"unknown","path":"/opt/odd","fix":"/opt/odd update"}}`
	case "kept":
		return "200 OK", `{"harnessId":"kept","binary":"kept","version":"1.0.0","minVersion":"2.0.0","status":{"type":"outdated","message":"kept 1.0.0 is too old. Update Node.js first","update":[]},"listing":{"type":"pending"},"upgrade":{"type":"unknown","path":"/n/node_modules/kept","fix":"kept 1.0.0 is too old. Update Node.js first"}}`
	case "nope":
		return "404 Not Found", `{"_tag":"HarnessNotFound","message":"no harness nope","harness":"nope","known":[]}`
	}
	version, status := w.before[id], harnessListing
	if w.upgraded[id] {
		version = w.after[id]
	}
	if version == "0.73.1" {
		status = `"minVersion":"0.84.3","status":{"type":"outdated","message":"pi 0.73.1 is too old","update":[]},"listing":{"type":"pending"}`
	}
	said := `"version":"` + version + `",`
	if version == "" {
		said = ""
		if id == "pi" {
			status = `"minVersion":"0.84.3","status":{"type":"outdated","message":"pi does not start","update":[]},"listing":{"type":"pending"}`
		}
	}
	return "200 OK", `{"harnessId":"` + id + `","binary":"` + id + `",` + said + status + `,"upgrade":{"type":"run","method":"self","path":"/h/.` + id + `/` + version + `/` + id + `","argv":["/h/bin/` + id + `","update"],"env":[{"name":"PNPM_HOME","value":"/h/pnpm"},{"name":"PATH","value":"/h/pnpm:/usr/bin"}],"directory":"/h/.vibest"}}`
}

func (w *upgradeWorld) runner(step upgradeStep) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.ran = append(w.ran, step)
	id := strings.TrimPrefix(step.Argv[0], "/h/bin/")
	if id == "broken" {
		return 0, errors.New("no such file or directory")
	}
	if w.code[id] == 0 {
		w.upgraded[id] = true
	}
	return w.code[id], nil
}

func newUpgradeWorld(t *testing.T) (*upgradeWorld, *api.Client) {
	w := &upgradeWorld{
		upgraded: map[string]bool{},
		before:   map[string]string{"claude": "2.1.353", "pi": "0.71.1", "opencode": "2.4.5", "broken": "1.0.0"},
		after:    map[string]string{"claude": "2.1.360", "pi": "0.71.1", "opencode": "2.4.5", "broken": "1.0.0"},
		code:     map[string]int{"opencode": 3},
	}
	socket := setupServer(t, func(request testkit.Request) (string, string) {
		switch {
		case request.Route == "/api/harness":
			return "200 OK", `{"data":[{"harnessId":"claude","binary":"claude",` + harnessListing + `},{"harnessId":"opencode","binary":"opencode",` + harnessListing + `},{"harnessId":"gone","binary":"gone","status":{"type":"missing","message":"gone is not on PATH"},"listing":{"type":"pending"}},{"harnessId":"odd","binary":"odd",` + harnessListing + `},{"harnessId":"pi","binary":"pi",` + harnessListing + `}],"cursor":{}}`
		case strings.HasPrefix(request.Route, "/api/session"):
			session := func(id, harness, state string) string {
				return `{"environmentId":"00000000-0000-4000-8000-000000000001","sessionId":"` + id + `","projectId":"prj_1","parentSessionId":null,"title":"t","agent":"general","harness":"` + harness + `","provider":null,"model":null,"runtime":"hc","directory":"/r","terminal":null,"to":[],"task":null,"execution":null,"state":"` + state + `","createdAt":1,"activeAt":1}`
			}
			return "200 OK", `{"data":[` + session("ses_1", "claude", "running") + "," + session("ses_2", "claude", "open") + "," + session("ses_3", "claude", "stopped") + `],"cursor":{},"environments":[]}`
		case strings.HasPrefix(request.Route, "/api/harness/"):
			return w.info(strings.TrimPrefix(request.Route, "/api/harness/"))
		}
		return "404 Not Found", "{}"
	})
	return w, api.Unix(socket)
}

func TestHarnessUpgradeRunsExactlyThePlanAndReportsTheVersions(t *testing.T) {
	w, client := newUpgradeWorld(t)
	var said []string
	report, err := upgradeHarnesses(client, new("claude"), harnessUpgrader{run: w.runner, say: func(line string) { said = append(said, line) }})
	if err != nil {
		t.Fatal(err)
	}
	if len(w.ran) != 1 || strings.Join(w.ran[0].Argv, " ") != "/h/bin/claude update" || strings.Join(w.ran[0].Env, " ") != "PNPM_HOME=/h/pnpm PATH=/h/pnpm:/usr/bin" || w.ran[0].Dir != "/h/.vibest" {
		t.Fatalf("ran %+v", w.ran)
	}
	row := report.Harnesses[0]
	if !report.OK || row.State != "upgraded" || *row.Before != "2.1.353" || *row.After != "2.1.360" || *row.Method != "self" || *row.Path != "/h/.claude/2.1.360/claude" || strings.Join(row.Command, " ") != "PNPM_HOME=/h/pnpm PATH=/h/pnpm:/usr/bin /h/bin/claude update" || row.Sessions != 2 {
		t.Fatalf("row %+v", row)
	}
	want := []string{
		"claude 2.1.353 at /h/.claude/2.1.353/claude, installed by claude's own installer",
		"Running: PNPM_HOME=/h/pnpm PATH=/h/pnpm:/usr/bin /h/bin/claude update",
		"claude upgraded: 2.1.353 → 2.1.360; vibestd now runs /h/.claude/2.1.360/claude",
		"2 claude sessions that are running keep the version they started with until they end; sessions started from now on run 2.1.360.",
	}
	if strings.Join(said, "\n") != strings.Join(want, "\n") {
		t.Fatalf("said:\n%s", strings.Join(said, "\n"))
	}
}

func TestHarnessUpgradeOfEveryHarnessGoesOnAfterAFailureAndRunsNothingItCannotProve(t *testing.T) {
	w, client := newUpgradeWorld(t)
	var said []string
	report, err := upgradeHarnesses(client, nil, harnessUpgrader{run: w.runner, say: func(line string) { said = append(said, line) }})
	if err != nil {
		t.Fatal(err)
	}
	states := []string{}
	for _, row := range report.Harnesses {
		states = append(states, row.ID+"="+row.State)
	}
	if strings.Join(states, " ") != "claude=upgraded opencode=failed odd=manual pi=current" || report.OK {
		t.Fatalf("states %v ok %v", states, report.OK)
	}
	if len(w.ran) != 3 {
		t.Fatalf("ran %+v", w.ran)
	}
	failed, manual := report.Harnesses[1], report.Harnesses[2]
	if failed.ExitCode == nil || *failed.ExitCode != 3 || failed.After != nil || failed.Fix != "fix what /h/bin/opencode said above, then run vibest harness upgrade opencode again" {
		t.Fatalf("failed %+v", failed)
	}
	if manual.Fix != "/opt/odd update" || manual.Command != nil || *manual.Method != "unknown" {
		t.Fatalf("manual %+v", manual)
	}
	if !strings.Contains(strings.Join(said, "\n"), "odd: not upgraded: vibest cannot tell how /opt/odd was installed, so it ran nothing. Fix: /opt/odd update") {
		t.Fatalf("said:\n%s", strings.Join(said, "\n"))
	}
	if got := report.verdict(); got != "1 upgraded, 1 already current, 2 not upgraded" {
		t.Fatalf("verdict %q", got)
	}
}

func TestHarnessUpgradeIsNotDoneWhileTheHarnessIsTooOldDoesNotStartOrGivesNoVersion(t *testing.T) {
	for _, c := range []struct{ id, before, after, want string }{
		{"pi", "0.73.1", "0.73.1", "pi: failed: pi 0.73.1 is too old"},
		{"pi", "0.73.1", "", "pi: failed: pi does not start"},
		{"grok", "0.2.9", "", "grok: failed: /h/bin/grok left an unreadable version. Fix: fix what /h/bin/grok said above, then run vibest harness upgrade grok again"},
	} {
		w, client := newUpgradeWorld(t)
		w.before[c.id], w.after[c.id] = c.before, c.after
		var said []string
		report, err := upgradeHarnesses(client, &c.id, harnessUpgrader{run: w.runner, say: func(line string) { said = append(said, line) }})
		if err != nil {
			t.Fatal(err)
		}
		if report.OK || report.Harnesses[0].State != "failed" || len(w.ran) != 1 || said[len(said)-1] != c.want {
			t.Fatalf("%s after %q: %+v\n%s", c.id, c.after, report.Harnesses[0], strings.Join(said, "\n"))
		}
	}
}

func TestHarnessUpgradeRunsNothingWhenTheFixIsWhatTheHarnessNeedsFirst(t *testing.T) {
	w, client := newUpgradeWorld(t)
	var said []string
	report, err := upgradeHarnesses(client, new("kept"), harnessUpgrader{run: w.runner, say: func(line string) { said = append(said, line) }})
	if err != nil {
		t.Fatal(err)
	}
	if report.OK || report.Harnesses[0].State != "manual" || len(w.ran) != 0 || said[0] != "kept: not upgraded: kept 1.0.0 is too old. Update Node.js first" {
		t.Fatalf("%+v\n%s", report.Harnesses[0], strings.Join(said, "\n"))
	}
}

func TestHarnessUpgradeReportsAMissingHarnessAProgramThatDoesNotStartAndAnUnknownId(t *testing.T) {
	w, client := newUpgradeWorld(t)
	u := harnessUpgrader{run: w.runner, say: func(string) {}}
	missing, err := upgradeHarnesses(client, new("gone"), u)
	if err != nil || missing.OK || missing.Harnesses[0].State != "missing" || missing.Harnesses[0].Method != nil || missing.Harnesses[0].Fix != "install gone so that gone is on PATH" {
		t.Fatalf("missing %+v %v", missing, err)
	}
	broken, err := upgradeHarnesses(client, new("broken"), u)
	if err != nil || broken.Harnesses[0].State != "failed" || broken.Harnesses[0].ExitCode != nil {
		t.Fatalf("broken %+v %v", broken, err)
	}
	if _, err := upgradeHarnesses(client, new("nope"), u); err == nil {
		t.Fatal("an unknown harness upgraded")
	}
}
