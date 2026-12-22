package cli

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
)

const (
	available    = `{"type":"available"}`
	notOnPath    = `{"type":"missing","message":"not on PATH"}`
	needsSetup   = `{"type":"setup","message":"not set up","setup":["vibest","harness","setup","agy"]}`
	launchPlace  = `{"type":"launch","runtime":"hc"}`
	inHerdr      = `{"type":"terminal","runtime":"herdr","terminal":{"id":"p1"}}`
	routerPlugin = `{"pluginId":"router","source":"/h/plugins/router.ts","revision":"1","loadedAt":1,"status":"active","calls":0,"changed":0,"crashed":0,"timedOut":0,"refused":0}`
	guardPlugin  = `{"pluginId":"vibest.guard","source":"builtin:vibest.guard","revision":"1","loadedAt":1,"status":"active","calls":0,"changed":0,"crashed":0,"timedOut":0,"refused":0}`
)

func harnessRow(id, status string) string {
	return `{"harnessId":"` + id + `","binary":"` + id + `","status":` + status + `,"listing":{"type":"pending"}}`
}

type firstRunWorld struct {
	mu        sync.Mutex
	place     string
	harnesses map[string]string
	plugins   string
	agents    string
	decides   bool
	starts    []string
	env       HostEnv
	client    *api.Client
}

func newFirstRunWorld(t *testing.T, harnesses map[string]string) *firstRunWorld {
	dir := testkit.TempDir(t)
	w := &firstRunWorld{place: launchPlace, harnesses: harnesses, plugins: guardPlugin, agents: agentPage, env: hostEnvIn(dir, "http://127.0.0.1:1")}
	w.client = userClient(startScriptedServer(t, dir, w.answer))
	return w
}

func (w *firstRunWorld) answer(method, path, body string) (int, string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	switch path {
	case "/api/session/attach":
		return 200, `{"projectId":"prj_1","directory":"/repo/root","place":` + w.place + `,"running":null}`
	case "/api/plugin":
		return 200, `{"data":[` + w.plugins + `],"cursor":{},"problems":[]}`
	case "/api/agent":
		return 200, w.agents
	case "/api/harness":
		var rows []string
		for _, id := range []string{"claude", "pi", "agy"} {
			if status, ok := w.harnesses[id]; ok {
				rows = append(rows, harnessRow(id, status))
			}
		}
		return 200, `{"data":[` + strings.Join(rows, ",") + `],"cursor":{}}`
	case "/api/harness/agy":
		return 200, harnessRow("agy", w.harnesses["agy"])
	case "/api/experimental/harness/agy/setup":
		if method == "POST" {
			w.harnesses["agy"] = available
			return 204, ""
		}
		return 200, `{"data":[{"harness":"agy","description":"Register the plugin","file":"/h/plugins.json","before":null,"after":"{}"}],"cursor":{}}`
	case "/api/session/launch", "/api/session/claim":
		w.starts = append(w.starts, body)
		_, saved := setting(savedDefaults(w.env.Home).DefaultVibestHarness)
		if !strings.Contains(body, `"harness":`) && !saved && !w.decides {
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

func TestFirstRunTakesTheOnlyHarnessWithoutAPickerAndTheNextRunShowsThePicker(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": notOnPath})
	ui := newScriptedUI(true, "")
	if err := w.run(entryArgs{}, ui); err != nil {
		t.Fatal(err)
	}
	w.started(t, "claude", "")
	if strings.Join(ui.stdout, "\n") != "defaultVibestHarness: claude (the only one found)\nsession ses_new is starting in hc t1" {
		t.Fatalf("stdout %q", ui.stdout)
	}
	if saved(t, w.env.Home, "defaultVibestHarness") != "claude" {
		t.Fatal("the harness was not saved")
	}
	if err := w.run(entryArgs{}, newScriptedUI(true, "3\n")); err != nil {
		t.Fatal(err)
	}
	w.started(t, "", "reviewer")
	if len(w.starts) != 1 {
		t.Fatalf("starts %q", w.starts)
	}
}

func TestFirstRunInARuntimesTerminalAsksAmongSeveralHarnessesAndKeepsTheOtherKeys(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": available})
	w.place = inHerdr
	w.write(t, `{"plugins":["-vibest.idle-stop"],"providers":{}}`)
	ui := newScriptedUI(true, "2\n")
	if err := w.run(entryArgs{}, ui); err != nil {
		t.Fatal(err)
	}
	if got := ui.asked.String(); got != "Which coding agent should vibest open? (saved as defaultVibestHarness)\n  1. claude\n  2. pi\nChoose [1]: " {
		t.Fatalf("asked %q", got)
	}
	w.started(t, "pi", "")
	data, _ := os.ReadFile(filepath.Join(w.env.Home, "vibest.json"))
	if string(data) != "{\n  \"plugins\": [\n    \"-vibest.idle-stop\"\n  ],\n  \"providers\": {},\n  \"defaultVibestHarness\": \"pi\"\n}\n" {
		t.Fatalf("saved %q", data)
	}
}

func TestFirstRunWithoutAUsableHarnessSaysWhatToInstall(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": notOnPath})
	err := w.run(entryArgs{}, newScriptedUI(true, ""))
	if err == nil || err.Error() != "SessionLaunchFailed: "+noHarnessHelp {
		t.Fatalf("%v", err)
	}
	if _, err := os.Stat(filepath.Join(w.env.Home, "vibest.json")); err == nil {
		t.Fatal("vibest.json written")
	}
}

func TestFirstRunOffersTheSetupOfTheChosenHarnessOnly(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "agy": needsSetup})
	err := w.run(entryArgs{}, newScriptedUI(true, "2\nn\n"))
	if err == nil || !strings.Contains(err.Error(), "agy is not set up") || saved(t, w.env.Home, "defaultVibestHarness") != "" {
		t.Fatalf("declined: %v", err)
	}
	ui := newScriptedUI(true, "2\ny\n")
	if err := w.run(entryArgs{}, ui); err != nil {
		t.Fatal(err)
	}
	w.started(t, "agy", "")
	if saved(t, w.env.Home, "defaultVibestHarness") != "agy" || !anyLine(ui.stdout, func(line string) bool { return line == "agy is set up." }) {
		t.Fatalf("stdout %q", ui.stdout)
	}
}

func TestTheAgentPickerStaysWhenSomethingElseNamesTheHarness(t *testing.T) {
	harnesses := map[string]string{"claude": available, "pi": available}

	flag := newFirstRunWorld(t, harnesses)
	for range 2 {
		if err := flag.run(entryArgs{Harness: new("pi")}, newScriptedUI(true, "3\n")); err != nil {
			t.Fatal(err)
		}
		flag.started(t, "pi", "reviewer")
	}
	if saved(t, flag.env.Home, "defaultVibestHarness") != "" {
		t.Fatal("--harness was saved")
	}

	router := newFirstRunWorld(t, harnesses)
	router.plugins, router.decides = guardPlugin+","+routerPlugin, true
	if err := router.run(entryArgs{}, newScriptedUI(true, "3\n")); err != nil {
		t.Fatal(err)
	}
	router.started(t, "", "reviewer")

	definition := newFirstRunWorld(t, harnesses)
	definition.agents, definition.decides = strings.Replace(agentPage, `"agentId":"general"`, `"agentId":"general","harness":"pi"`, 1), true
	if err := definition.run(entryArgs{}, newScriptedUI(true, "\n")); err != nil {
		t.Fatal(err)
	}
	definition.started(t, "", "general")
}

func TestAFileWithCommentsKeepsThePickerOnEveryRun(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": available})
	commented := "// mine\n{ \"logLevel\": \"debug\" }\n"
	w.write(t, commented)
	for _, run := range []struct{ answers, harness, agent string }{{"\n2\n", "pi", "general"}, {"3\n1\n", "claude", "reviewer"}} {
		if err := w.run(entryArgs{}, newScriptedUI(true, run.answers)); err != nil {
			t.Fatal(err)
		}
		w.started(t, run.harness, run.agent)
		if data, _ := os.ReadFile(filepath.Join(w.env.Home, "vibest.json")); string(data) != commented {
			t.Fatalf("changed %q", data)
		}
	}
}

func TestAHarnessIsStillAskedForWhenAPluginLeavesItOpenOrAnAgentIsNamed(t *testing.T) {
	w := newFirstRunWorld(t, map[string]string{"claude": available, "pi": available})
	w.plugins = routerPlugin
	if err := w.run(entryArgs{}, newScriptedUI(true, "3\n2\n")); err != nil {
		t.Fatal(err)
	}
	w.started(t, "pi", "reviewer")

	named := newFirstRunWorld(t, map[string]string{"claude": available, "pi": available})
	if err := named.run(entryArgs{Agent: new("coordinator")}, newScriptedUI(true, "1\n")); err != nil {
		t.Fatal(err)
	}
	named.started(t, "claude", "coordinator")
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
