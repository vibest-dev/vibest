package cli

import (
	"maps"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
)

const (
	available   = `{"type":"available"}`
	notOnPath   = `{"type":"missing","message":"not on PATH"}`
	outdated    = `{"type":"outdated","message":"pi 0.74.2 is too old. Run vibest harness upgrade pi","update":["vibest","harness","upgrade","pi"]}`
	piIsGone    = `{"type":"missing","message":"pi is not on PATH"}`
	needsSetup  = `{"type":"setup","message":"not set up","setup":["vibest","harness","setup","agy"]}`
	launchPlace = `{"type":"launch","runtime":"hc"}`
	inHerdr     = `{"type":"terminal","runtime":"herdr","terminal":{"id":"p1"}}`
)

func harnessRow(id, status string) string {
	return `{"harnessId":"` + id + `","binary":"` + id + `","status":` + status + `,"listing":{"type":"pending"}}`
}

type firstRunWorld struct {
	mu             sync.Mutex
	place          string
	harnesses      map[string]string
	onNewLoginPath map[string]string
	loginPathReads int
	starts         []string
	env            HostEnv
	client         *api.Client
}

func newFirstRunWorld(t *testing.T, harnesses map[string]string) *firstRunWorld {
	dir := testkit.TempDir(t)
	w := &firstRunWorld{place: launchPlace, harnesses: harnesses, env: hostEnvIn(dir, "http://127.0.0.1:1")}
	w.client = userClient(startScriptedServer(t, dir, w.answer))
	return w
}

func (w *firstRunWorld) answer(method, path, body string) (int, string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	switch path {
	case "/api/session/attach":
		if w.place == "" {
			return 503, `{"_tag":"NoRuntime","message":"no runtime was detected in this environment"}`
		}
		return 200, `{"projectId":"prj_1","directory":"/repo/root","place":` + w.place + `,"running":null}`
	case "/api/agent":
		return 200, agentPage
	case "/api/harness":
		var rows []string
		for _, id := range []string{"claude", "pi", "agy"} {
			if status, ok := w.harnesses[id]; ok {
				rows = append(rows, harnessRow(id, status))
			}
		}
		return 200, `{"data":[` + strings.Join(rows, ",") + `],"cursor":{}}`
	case "/api/harness/claude":
		w.loginPathReads++
		maps.Copy(w.harnesses, w.onNewLoginPath)
		return 200, harnessRow("claude", w.harnesses["claude"])
	case "/api/harness/agy", "/api/harness/pi":
		id := strings.TrimPrefix(path, "/api/harness/")
		return 200, harnessRow(id, w.harnesses[id])
	case "/api/experimental/harness/agy/setup":
		if method == "POST" {
			w.harnesses["agy"] = available
			return 204, ""
		}
		return 200, `{"data":[{"harness":"agy","description":"Register the plugin","file":"/h/plugins.json","before":null,"after":"{}"}],"cursor":{}}`
	case "/api/session/launch", "/api/session/claim":
		w.starts = append(w.starts, body)
		harness, saved := setting(savedDefaults(w.env.Home).DefaultVibestHarness)
		opensPi := harness == "pi" || strings.Contains(body, `"harness":"pi"`)
		if opensPi && w.harnesses["pi"] == piIsGone && path == "/api/session/claim" {
			return 422, `{"_tag":"HarnessUnavailable","message":"pi is not on PATH","action":"Choose another harness (\u0060vibest harness ls\u0060), or fix what the message names.","actionBy":"caller","harness":"pi","status":` + piIsGone + `}`
		}
		if opensPi && w.harnesses["pi"] == piIsGone {
			return 500, `{"_tag":"SessionLaunchFailed","message":"pi is not on PATH","action":"Fix the cause the message names and start it again.","actionBy":"user"}`
		}
		if opensPi && w.harnesses["pi"] == outdated {
			return 500, `{"_tag":"SessionLaunchFailed","message":"pi 0.74.2 is too old. Run vibest harness upgrade pi","action":"Fix the cause the message names and start it again.","actionBy":"user"}`
		}
		if !strings.Contains(body, `"harness":`) && !saved {
			return 500, `{"_tag":"SessionLaunchFailed","message":"no harness was chosen: pass --harness, or save a default with vibest config set defaultVibestHarness <harness>"}`
		}
		if path == "/api/session/claim" {
			return 200, `{"sessionId":"ses_new","directory":"/repo/root","harnessSessionId":null,"projectId":"prj_1","command":{"file":"pi","args":[],"env":{}}}`
		}
		return 200, `{"sessionId":"ses_new","projectId":"prj_1","runtime":"hc","terminal":{"id":"t1"},"location":"hc t1","attach":null}`
	}
	return 404, "{}"
}

func (w *firstRunWorld) run(cmd entryArgs, ui *scriptedUI) error {
	w.starts = nil
	ctx := entryContext{Here: "/repo/root", CallerEnv: map[string]string{}, Env: w.env, SuppressUpdateNotice: true, Pid: 1}
	_, err := runDefaultWith(w.client, samplePing(""), cmd, ui, ctx)
	return err
}

func (w *firstRunWorld) started(t *testing.T, harness, agent string) {
	t.Helper()
	if len(w.starts) == 0 {
		t.Fatal("nothing was started")
	}
	body := parsedBody(t, w.starts[len(w.starts)-1])
	for key, want := range map[string]string{"harness": harness, "agent": agent} {
		if got, ok := body.Get(key); (want == "" && ok) || (want != "" && got != want) {
			t.Fatalf("%s: got %v, want %q", key, got, want)
		}
	}
}

func (w *firstRunWorld) write(t *testing.T, config string) {
	t.Helper()
	if err := os.MkdirAll(w.env.Home, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(w.env.Home, "vibest.json"), []byte(config), 0o644); err != nil {
		t.Fatal(err)
	}
}

const agentQuestion = "Agent for this session:\n  1. coordinator   directs the work\n  2. general       does the work itself\n  3. reviewer      reviews\nChoose [1]: "

func TestTheFirstRunAndTheNextAskForTheAgentWithCoordinatorPreselectedAndSaveOnlyTheHarness(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": notOnPath})
	ui := newScriptedUI(true, "\n")
	if err := w.run(entryArgs{}, ui); err != nil {
		t.Fatal(err)
	}
	if got := ui.asked.String(); got != agentQuestion {
		t.Fatalf("asked %q", got)
	}
	w.started(t, "claude", "coordinator")
	if strings.Join(ui.stdout, "\n") != "defaultVibestHarness: claude (the only one found)\nsession ses_new is starting in hc t1" {
		t.Fatalf("stdout %q", ui.stdout)
	}
	if saved(t, w.env.Home, "defaultVibestHarness") != "claude" || saved(t, w.env.Home, "defaultVibestAgent") != "" {
		t.Fatal("not just the harness was saved")
	}
	next := newScriptedUI(true, "3\n")
	if err := w.run(entryArgs{}, next); err != nil {
		t.Fatal(err)
	}
	if got := next.asked.String(); got != agentQuestion {
		t.Fatalf("asked %q", got)
	}
	w.started(t, "", "reviewer")
	if len(w.starts) != 1 {
		t.Fatalf("starts %q", w.starts)
	}
}

func TestTheAgentListedFirstIsPreselectedAndTheOrderOfTheServerIsKept(t *testing.T) {
	socket := startScriptedServer(t, testkit.TempDir(t), func(_, _, _ string) (int, string) {
		return 200, `{"data":[{"agentId":"reviewer","description":"reviews","plugin":"p"},{"agentId":"coordinator","description":"directs the work","plugin":"vibest.agent"}],"cursor":{},"invalid":[]}`
	})
	ui := newScriptedUI(true, "\n")
	picked, err := chooseAgent(userClient(socket), ui, "Agent:")
	if err != nil || picked.AgentId != "reviewer" {
		t.Fatalf("%+v %v", picked, err)
	}
	if got := ui.asked.String(); got != "Agent:\n  1. reviewer      reviews\n  2. coordinator   directs the work\nChoose [1]: " {
		t.Fatalf("asked %q", got)
	}
}

func TestFirstRunInARuntimesTerminalAsksAmongSeveralHarnessesAndKeepsTheOtherKeys(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": available})
	w.place = inHerdr
	w.write(t, `{"plugins":["-vibest.idle-stop"],"providers":{}}`)
	ui := newScriptedUI(true, "\n2\n")
	if err := w.run(entryArgs{}, ui); err != nil {
		t.Fatal(err)
	}
	if got := ui.asked.String(); got != agentQuestion+"Which coding agent should vibest open? (saved as defaultVibestHarness)\n  1. claude\n  2. pi\nChoose [1]: " {
		t.Fatalf("asked %q", got)
	}
	w.started(t, "pi", "coordinator")
	data, _ := os.ReadFile(filepath.Join(w.env.Home, "vibest.json"))
	if string(data) != "{\n  \"plugins\": [\n    \"-vibest.idle-stop\"\n  ],\n  \"providers\": {},\n  \"defaultVibestHarness\": \"pi\"\n}\n" {
		t.Fatalf("saved %q", data)
	}
}

func TestFirstRunWithoutAUsableHarnessSaysWhatToDoBeforeItAsksAnything(t *testing.T) {
	const noRuntime = ""
	for _, place := range []string{noRuntime, launchPlace} {
		for pi, want := range map[string]string{notOnPath: noHarnessHelp(), outdated: "pi 0.74.2 is too old. Run vibest harness upgrade pi"} {
			w := newFirstRunWorld(t, map[string]string{"claude": notOnPath, "pi": pi})
			w.place = place
			ui := newScriptedUI(true, "\n")
			err := w.run(entryArgs{}, ui)
			if err == nil || err.Error() != "SessionLaunchFailed: "+want {
				t.Fatalf("%v", err)
			}
			if ui.asked.String() != "" {
				t.Fatalf("asked %q", ui.asked.String())
			}
			if _, err := os.Stat(filepath.Join(w.env.Home, "vibest.json")); err == nil {
				t.Fatal("vibest.json written")
			}
		}
	}
}

func TestAHarnessThatIsGoneIsRefusedWithTheCommandThatInstallsIt(t *testing.T) {
	const want = "SessionLaunchFailed: pi is not on PATH\nNext: Install it, then run vibest again:\n  curl -fsSL https://pi.dev/install.sh | sh"
	for _, c := range []struct {
		name, claude, place, asked string
		cmd                        entryArgs
	}{
		{"saved, and no other", notOnPath, launchPlace, "", entryArgs{}},
		{"saved, and another works", available, launchPlace, agentQuestion, entryArgs{}},
		{"saved, and another works, in a runtime's terminal", available, inHerdr, agentQuestion, entryArgs{}},
		{"named", available, launchPlace, "", entryArgs{Harness: new("pi")}},
	} {
		w := newFirstRunWorld(t, map[string]string{"claude": c.claude, "pi": piIsGone})
		w.place = c.place
		if c.cmd.Harness == nil {
			w.write(t, `{"defaultVibestHarness":"pi"}`)
		}
		ui := newScriptedUI(true, "\n")
		if err := w.run(c.cmd, ui); err == nil || err.Error() != want {
			t.Fatalf("%s: %v", c.name, err)
		}
		if got := ui.asked.String(); got != c.asked {
			t.Fatalf("%s: asked %q", c.name, got)
		}
	}
}

func TestAHarnessThatIsTooOldKeepsTheQuestionAndTheServersRefusal(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": notOnPath, "pi": outdated})
	w.write(t, `{"defaultVibestHarness":"pi"}`)
	ui := newScriptedUI(true, "\n")
	err := w.run(entryArgs{}, ui)
	if apiErr, ok := asAPIError(err); !ok || apiErr.Tagged.Message != "pi 0.74.2 is too old. Run vibest harness upgrade pi" {
		t.Fatalf("%v", err)
	}
	if got := ui.asked.String(); got != agentQuestion {
		t.Fatalf("asked %q", got)
	}
}

func TestOpeningAConversationAgainKeepsTheServersRefusal(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": piIsGone})
	for _, cmd := range []entryArgs{{Resume: new("ses_old"), Harness: new("pi")}, {Continue: true, Harness: new("pi")}} {
		if err := refuseWithoutHarness(w.client, cmd, w.env.Home); err != nil {
			t.Fatal(err)
		}
		if apiErr, ok := asAPIError(w.run(cmd, newScriptedUI(true, ""))); !ok || apiErr.Tagged.Message != "pi is not on PATH" {
			t.Fatalf("%+v", apiErr)
		}
	}
}

func TestAHarnessInstalledWhereOnlyANewTerminalLooksIsFoundByTheNextRun(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": notOnPath, "pi": notOnPath})
	if err := w.run(entryArgs{}, newScriptedUI(true, "\n")); err == nil || w.loginPathReads != 1 {
		t.Fatalf("%v after %d reads", err, w.loginPathReads)
	}
	w.onNewLoginPath = map[string]string{"pi": available}
	if err := w.run(entryArgs{}, newScriptedUI(true, "\n")); err != nil {
		t.Fatal(err)
	}
	w.started(t, "pi", "coordinator")
	if err := w.run(entryArgs{}, newScriptedUI(true, "\n")); err != nil || w.loginPathReads != 2 {
		t.Fatalf("%v after %d reads", err, w.loginPathReads)
	}
}

func TestFirstRunOffersTheSetupOfTheChosenHarnessOnly(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "agy": needsSetup})
	err := w.run(entryArgs{}, newScriptedUI(true, "\n2\nn\n"))
	if err == nil || !strings.Contains(err.Error(), "agy is not set up") || saved(t, w.env.Home, "defaultVibestHarness") != "" {
		t.Fatalf("declined: %v", err)
	}
	ui := newScriptedUI(true, "\n2\ny\n")
	if err := w.run(entryArgs{}, ui); err != nil {
		t.Fatal(err)
	}
	w.started(t, "agy", "coordinator")
	if saved(t, w.env.Home, "defaultVibestHarness") != "agy" || !anyLine(ui.stdout, func(line string) bool { return line == "agy is set up." }) {
		t.Fatalf("stdout %q", ui.stdout)
	}
}

func TestAHarnessNamedByFlagIsUsedAndNotSaved(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": available})
	if err := w.run(entryArgs{Harness: new("pi")}, newScriptedUI(true, "3\n")); err != nil {
		t.Fatal(err)
	}
	w.started(t, "pi", "reviewer")
	if saved(t, w.env.Home, "defaultVibestHarness") != "" {
		t.Fatal("--harness was saved")
	}
}

func TestAFileWithCommentsIsLeftAsItIsAndTheHarnessIsAskedForOnEveryRun(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": available})
	commented := "// mine\n{ \"logLevel\": \"debug\" }\n"
	w.write(t, commented)
	for _, run := range []struct{ answers, harness, agent string }{{"\n2\n", "pi", "coordinator"}, {"3\n1\n", "claude", "reviewer"}} {
		if err := w.run(entryArgs{}, newScriptedUI(true, run.answers)); err != nil {
			t.Fatal(err)
		}
		w.started(t, run.harness, run.agent)
		if data, _ := os.ReadFile(filepath.Join(w.env.Home, "vibest.json")); string(data) != commented {
			t.Fatalf("changed %q", data)
		}
	}
}

func TestAHarnessIsAskedForWhenAnAgentIsNamed(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": available})
	if err := w.run(entryArgs{Agent: new("coordinator")}, newScriptedUI(true, "1\n")); err != nil {
		t.Fatal(err)
	}
	w.started(t, "claude", "coordinator")
}

func TestWithoutATerminalTheServersRefusalIsShownAndNothingIsAsked(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available})
	ui := newScriptedUI(false, "")
	err := w.run(entryArgs{Detach: true}, ui)
	if !isNoHarnessChosen(err) || len(w.starts) != 1 || len(ui.stdout) != 0 {
		t.Fatalf("%v, starts %q, stdout %q", err, w.starts, ui.stdout)
	}
	if saved(t, w.env.Home, "defaultVibestHarness") != "" {
		t.Fatal("a harness was saved")
	}
}
