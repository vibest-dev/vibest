package cli

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

const unitHome = "/nonexistent-vibest-home"

func runtimeReport(rows ...api.RuntimeCheck) *doctorReport {
	report := newDoctorReport(unitHome)
	report.checkRuntimes(&api.ExperimentalRuntimeDoctorResponse{Data: rows}, false)
	return report
}

func TestDoctorRuntimeLinesStateEachRuntimeOnceWithItsFix(t *testing.T) {
	hcOnline := api.RuntimeCheck{Runtime: "hc", Status: "online", Name: "herdr-core 0.1.22", Checks: []api.RuntimeCheckChecksItem{}}
	herdrMissing := api.RuntimeCheck{Runtime: "herdr", Status: "offline", Reason: new("herdr is not on PATH"), Name: "herdr", Checks: []api.RuntimeCheckChecksItem{{Message: "herdr is not on PATH", Fix: new("install herdr: https://herdr.dev")}}}
	hcOffline := api.RuntimeCheck{Runtime: "hc", Status: "offline", Reason: new("no herdr-core answers"), Name: "herdr-core", Checks: []api.RuntimeCheckChecksItem{{Message: "herdr-core is not running", Fix: new("hc server start")}}}

	healthy := runtimeReport(hcOnline, herdrMissing)
	if got := strings.Join(healthy.runtimeLines, "\n"); got != "- herdr-core 0.1.22: online\n- herdr: not running (optional)" {
		t.Fatal(got)
	}
	if healthy.verdict() != "✔ No issues found." || !healthy.Runtimes[1].Optional || healthy.Runtimes[0].Version != "0.1.22" {
		t.Fatalf("%q %+v", healthy.verdict(), healthy.Runtimes)
	}

	offline := runtimeReport(hcOffline, herdrMissing)
	if got := strings.Join(offline.runtimeLines, "\n"); got != "- herdr-core: offline (herdr-core is not running). Fix: hc server start\n- herdr: not running (optional)" {
		t.Fatal(got)
	}
	if got := offline.verdict(); got != "✘ 1 issue: herdr-core offline. Run the Fix lines above." {
		t.Fatal(got)
	}

	herdrSaved := newDoctorReport(unitHome)
	herdrSaved.Defaults.Runtime = new("herdr")
	herdrSaved.checkRuntimes(&api.ExperimentalRuntimeDoctorResponse{Data: []api.RuntimeCheck{hcOffline, herdrMissing}}, false)
	if got := strings.Join(herdrSaved.runtimeLines, "\n"); got != "- herdr-core: not running (optional)\n- herdr: offline (herdr is not on PATH). Fix: install herdr: https://herdr.dev" {
		t.Fatal(got)
	}

	hooks := api.RuntimeCheck{Runtime: "herdr", Status: "online", Name: "herdr 0.9.5", Checks: []api.RuntimeCheckChecksItem{
		{Ok: true, Subject: new("pi"), Message: "herdr can see its state, hook current"},
		{Ok: true, Subject: new("claude"), Message: "herdr can see its state, hook current"},
		{Subject: new("agy"), Message: "herdr cannot see its state, hook missing; its agents never become ready", Fix: new("herdr integration install agy")},
		{Subject: new("opencode"), Message: "herdr cannot see its state, hook outdated; its agents never become ready", Fix: new("herdr integration install opencode")},
	}}
	mixed := runtimeReport(hcOnline, hooks)
	if got := mixed.runtimeLines[1]; got != "- herdr 0.9.5: online · state hooks: pi, claude current; agy missing, opencode outdated. Fix: herdr integration install agy && herdr integration install opencode" {
		t.Fatal(got)
	}
	if got := mixed.verdict(); got != "✘ 2 issues: herdr cannot see agy or opencode. Run the Fix lines above." {
		t.Fatal(got)
	}
	if mixed.Runtimes[1].Optional {
		t.Fatalf("%+v", mixed.Runtimes[1])
	}
	if hooks := mixed.Runtimes[1].Hooks; len(hooks) != 4 || hooks[2] != (doctorHook{Harness: "agy", State: "missing"}) {
		t.Fatalf("%+v", hooks)
	}

	verbose := newDoctorReport(unitHome)
	verbose.checkRuntimes(&api.ExperimentalRuntimeDoctorResponse{Data: []api.RuntimeCheck{hooks}}, true)
	if got := verbose.runtimeLines[1:3]; got[0] != "    ✔ pi: herdr can see its state, hook current" || !strings.HasPrefix(got[1], "    ✔ claude: ") {
		t.Fatalf("%q", got)
	}

	incompatible := api.RuntimeCheck{Runtime: "hc", Status: "blocked", Reason: new("herdr-core 0.1.20 is too old; vibest needs 0.1.22"), Name: "herdr-core", Checks: []api.RuntimeCheckChecksItem{}}
	herdrOnline := api.RuntimeCheck{Runtime: "herdr", Status: "online", Name: "herdr 0.9.5", Checks: []api.RuntimeCheckChecksItem{}}
	stale := runtimeReport(herdrOnline, incompatible)
	if got := stale.runtimeLines[1]; !strings.HasPrefix(got, "- herdr-core: blocked (herdr-core 0.1.20 is too old; vibest needs 0.1.22). Fix: ") || stale.Runtimes[1].Optional || len(stale.Issues) != 1 {
		t.Fatalf("%q %+v", got, stale.Issues)
	}

	none := runtimeReport()
	if none.runtimeLines[0] != "- none loaded; agents have nowhere to run. Fix: remove -vibest.runtime-herdr-core from plugins in "+pathJoin(unitHome, "vibest.json") || none.verdict() != "✘ 1 issue: no runtime loaded. Run the Fix lines above." {
		t.Fatalf("%q %q", none.runtimeLines, none.verdict())
	}
}

func TestDoctorTreatsMissingHooksOnNonDefaultRuntimeAsOptional(t *testing.T) {
	hcOnline := api.RuntimeCheck{Runtime: "hc", Status: "online", Name: "herdr-core 0.1.22", Checks: []api.RuntimeCheckChecksItem{}}
	herdrMissingHooks := api.RuntimeCheck{Runtime: "herdr", Status: "online", Name: "herdr 0.9.5", Checks: []api.RuntimeCheckChecksItem{
		{Subject: new("pi"), Message: "herdr cannot see its state, hook not installed; its agents never become ready", Fix: new("herdr integration install pi")},
		{Subject: new("claude"), Message: "herdr cannot see its state, hook not installed; its agents never become ready", Fix: new("herdr integration install claude")},
		{Subject: new("grok"), Message: "herdr cannot see its state, hook not installed; its agents never become ready", Fix: new("herdr integration install grok")},
		{Subject: new("opencode"), Message: "herdr cannot see its state, hook not installed; its agents never become ready", Fix: new("herdr integration install opencode")},
	}}

	for _, saved := range []*string{nil, new("hc")} {
		report := newDoctorReport(unitHome)
		report.Defaults.Runtime = saved
		report.checkRuntimes(&api.ExperimentalRuntimeDoctorResponse{Data: []api.RuntimeCheck{hcOnline, herdrMissingHooks}}, false)
		report.OK = len(report.Issues) == 0
		wantLines := "- herdr-core 0.1.22: online\n- herdr 0.9.5: online (optional; state hooks not installed for pi, claude, grok, opencode)"
		if got := strings.Join(report.runtimeLines, "\n"); got != wantLines {
			t.Fatal(got)
		}
		wantRendered := "\nRuntimes\n" + wantLines + "\n\n✔ No issues found."
		if got := report.render(); !strings.HasSuffix(got, wantRendered) {
			t.Fatal(got)
		}
		if !report.OK || report.verdict() != "✔ No issues found." || len(report.Issues) != 0 || !report.Runtimes[1].Optional || report.Runtimes[1].Fix != "" || len(report.Runtimes[1].Hooks) != 4 {
			t.Fatalf("%q %+v %+v", report.verdict(), report.Runtimes[1], report.Issues)
		}
	}

	hcOffline := api.RuntimeCheck{Runtime: "hc", Status: "offline", Reason: new("no herdr-core answers"), Name: "herdr-core", Checks: []api.RuntimeCheckChecksItem{{Message: "herdr-core is not running", Fix: new("hc server start")}}}
	noHealthy := runtimeReport(hcOffline, herdrMissingHooks)
	if noHealthy.Runtimes[1].Optional || len(noHealthy.Issues) != 5 {
		t.Fatalf("%+v %+v", noHealthy.Runtimes[1], noHealthy.Issues)
	}
	if got := noHealthy.runtimeLines[1]; got != "- herdr 0.9.5: online · state hooks: pi not installed, claude not installed, grok not installed, opencode not installed. Fix: herdr integration install pi && herdr integration install claude && herdr integration install grok && herdr integration install opencode" {
		t.Fatal(got)
	}
	if got := noHealthy.verdict(); got != "✘ 5 issues: herdr-core offline; herdr cannot see pi, claude, grok or opencode. Run the Fix lines above." {
		t.Fatal(got)
	}

	asDefault := newDoctorReport(unitHome)
	asDefault.Defaults.Runtime = new("herdr")
	asDefault.checkRuntimes(&api.ExperimentalRuntimeDoctorResponse{Data: []api.RuntimeCheck{hcOnline, herdrMissingHooks}}, false)
	if got := asDefault.runtimeLines[1]; got != "- herdr 0.9.5: online · state hooks: pi not installed, claude not installed, grok not installed, opencode not installed. Fix: herdr integration install pi && herdr integration install claude && herdr integration install grok && herdr integration install opencode" {
		t.Fatal(got)
	}
	if got := asDefault.verdict(); got != "✘ 4 issues: herdr cannot see pi, claude, grok or opencode. Run the Fix lines above." {
		t.Fatal(got)
	}
	if asDefault.Runtimes[1].Optional || len(asDefault.Issues) != 4 {
		t.Fatalf("%+v %+v", asDefault.Runtimes[1], asDefault.Issues)
	}

	otherFailing := api.RuntimeCheck{Runtime: "herdr", Status: "online", Name: "herdr 0.9.5", Checks: []api.RuntimeCheckChecksItem{
		{Message: "herdr daemon did not answer", Fix: new("herdr server start")},
		{Subject: new("pi"), Message: "herdr cannot see its state, hook not installed; its agents never become ready", Fix: new("herdr integration install pi")},
	}}
	withOther := newDoctorReport(unitHome)
	withOther.Defaults.Runtime = new("hc")
	withOther.checkRuntimes(&api.ExperimentalRuntimeDoctorResponse{Data: []api.RuntimeCheck{hcOnline, otherFailing}}, false)
	if withOther.Runtimes[1].Optional || len(withOther.Issues) != 2 {
		t.Fatalf("%+v %+v", withOther.Runtimes[1], withOther.Issues)
	}
	if got := withOther.runtimeLines[1]; got != "- herdr 0.9.5: online · state hooks: pi not installed · herdr daemon did not answer. Fix: herdr server start && herdr integration install pi" {
		t.Fatal(got)
	}
	if got := withOther.verdict(); got != "✘ 2 issues: herdr: herdr daemon did not answer; herdr cannot see pi. Run the Fix lines above." {
		t.Fatal(got)
	}
}

func TestDoctorExits0WhenNonDefaultRuntimeOnlyMissesHooks(t *testing.T) {
	version, err := packageVersion()
	if err != nil {
		t.Fatal(err)
	}
	routes := doctorRoutes(version)
	routes["GET /api/experimental/server/concurrency"] = `{"max":1,"problems":[],"unsupported":[]}`
	routes["POST /api/experimental/runtime/doctor"] = `{"data":[{"runtime":"hc","status":"online","name":"herdr-core 0.1.22","checks":[]},{"runtime":"herdr","status":"online","name":"herdr 0.9.5","checks":[{"ok":false,"subject":"pi","message":"herdr cannot see its state, hook not installed; its agents never become ready","fix":"herdr integration install pi"},{"ok":false,"subject":"claude","message":"herdr cannot see its state, hook not installed; its agents never become ready","fix":"herdr integration install claude"},{"ok":false,"subject":"grok","message":"herdr cannot see its state, hook not installed; its agents never become ready","fix":"herdr integration install grok"},{"ok":false,"subject":"opencode","message":"herdr cannot see its state, hook not installed; its agents never become ready","fix":"herdr integration install opencode"}]}],"cursor":{}}`

	clean := runDoctorAgainst(t, routes)
	wantBlock := "\nRuntimes\n- herdr-core 0.1.22: online\n- herdr 0.9.5: online (optional; state hooks not installed for pi, claude, grok, opencode)\n"
	if clean.Code != 0 || clean.Stderr != "" || !strings.Contains(clean.Stdout, wantBlock) || !strings.HasSuffix(clean.Stdout, "\n\n✔ No issues found.\n") {
		t.Fatalf("%+v", clean)
	}

	asJSON := runDoctorAgainst(t, routes, "--json")
	var decoded struct {
		OK       bool
		Runtimes []doctorRuntime
		Issues   []doctorIssue
	}
	if err := json.Unmarshal([]byte(asJSON.Stdout), &decoded); err != nil || asJSON.Code != 0 {
		t.Fatalf("%v %+v", err, asJSON)
	}
	if !decoded.OK || len(decoded.Issues) != 0 || len(decoded.Runtimes) != 2 || !decoded.Runtimes[1].Optional || decoded.Runtimes[1].Fix != "" || len(decoded.Runtimes[1].Hooks) != 4 {
		t.Fatalf("%+v", decoded)
	}

	h := harnessWithHomeAndWorkdir(t)
	if err := os.WriteFile(filepath.Join(h.home, "vibest.json"), []byte(`{"defaultVibestRuntime":"herdr"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	startScriptedServer(t, h.home, func(method, path, _ string) (int, string) {
		if body, ok := routes[method+" "+path]; ok {
			return 200, body
		}
		return 404, "{}"
	})
	asDefault := h.run(t, []string{"doctor"}, "PATH=/usr/bin:/bin")
	wantDefault := "\nRuntimes\n- herdr-core 0.1.22: online\n- herdr 0.9.5: online · state hooks: pi not installed, claude not installed, grok not installed, opencode not installed. Fix: herdr integration install pi && herdr integration install claude && herdr integration install grok && herdr integration install opencode\n"
	if asDefault.Code != 1 || h.sentinelRan() || !strings.Contains(asDefault.Stdout, wantDefault) || !strings.HasSuffix(asDefault.Stdout, "\n\n✘ 4 issues: herdr cannot see pi, claude, grok or opencode. Run the Fix lines above.\n") {
		t.Fatalf("%+v", asDefault)
	}
}

func TestDoctorHarnessProblemKeepsOnlyWhatTheHarnessSaid(t *testing.T) {
	for _, c := range [][2]string{
		{"agy model discovery failed: agy gave no model list: Error: Please sign in to view available models. Launch the CLI without arguments to sign in.", "Error: Please sign in to view available models. Launch the CLI without arguments to sign in."},
		{"agy model discovery failed: agyx did not list its models: Error: timed out", "Error: timed out"},
		{"agy is not on PATH", "agy is not on PATH"},
	} {
		if got := plainHarnessProblem("agy", c[0]); got != c[1] {
			t.Fatalf("%q -> %q", c[0], got)
		}
	}
}

func TestDoctorSignedOutHarnessSaysSoWithItsFix(t *testing.T) {
	got := cannotList("agy", "agy model discovery failed: agy gave no model list: Error: Please sign in to view available models. Launch the CLI without arguments to sign in.")
	if got.text != "not signed in" || got.info.Fix != signInFix("agy", runtime.GOOS) || got.problem != "not signed in" {
		t.Fatalf("%+v", got)
	}
	for _, c := range [][2]string{{"grok", "grok gave no model list: Error: Not signed in"}, {"pi", "pi gave no model list: Not logged in"}} {
		if got := cannotList(c[0], c[1]); got.text != "not signed in" || got.info.Fix != signInFix(c[0], runtime.GOOS) {
			t.Fatalf("%s: %+v", c[0], got)
		}
	}
	if got := signInFix("agy", "linux"); got != "run agy once and sign in" {
		t.Fatal(got)
	}
	if got := signInFix("agy", "darwin"); got != "run agy once and sign in; if agy already works in a terminal on this Mac's desktop, run vibest server restart in that terminal: a vibestd started over ssh may not see that sign-in" {
		t.Fatal(got)
	}
	next := cannotList("pi", "HarnessFailed: pi did not answer\nNext: pi --version")
	if next.text != "HarnessFailed: pi did not answer" || next.info.Fix != "pi --version" {
		t.Fatalf("%+v", next)
	}
}

func TestDoctorAgentsAndPluginsAreOneLineEachWithProblemsBelow(t *testing.T) {
	report := newDoctorReport(unitHome)
	report.checkAgents(&api.AgentListResponse{Data: []api.AgentPageDataItem{{AgentId: "general"}, {AgentId: "explorer"}}, Invalid: []api.AgentPageInvalidItem{{Source: "/a", Error: "e", Plugin: "p"}}})
	report.checkPlugins(&api.PluginListResponse{Data: []api.PluginPageDataItem{
		{PluginId: "router", Source: "/home/me/.vibest/plugins/router.ts", Status: api.PluginPageDataItemStatusActive},
		{PluginId: "vibest.claude", Source: "builtin:claude", Status: api.PluginPageDataItemStatusActive},
		{PluginId: "vibest.pi", Source: "builtin:pi", Status: api.PluginPageDataItemStatusActive},
	}})
	want := "Agents: general, explorer\n- /a: e. Fix: fix or remove /a\nPlugins: router (yours), 2 built-in"
	if got := strings.Join(report.bottom, "\n"); got != want {
		t.Fatal(got)
	}
	if report.Plugins.Builtin != 2 || len(report.Plugins.Yours) != 1 || len(report.Issues) != 1 {
		t.Fatalf("%+v %+v", report.Plugins, report.Issues)
	}
	if got := plural(1, "model", "models") + " " + plural(2, "model", "models"); got != "1 model 2 models" {
		t.Fatal(got)
	}
}

func TestDoctorQueriesServerFormatsAllSectionsAndExits1OnIssues(t *testing.T) {
	version, err := packageVersion()
	if err != nil {
		t.Fatal(err)
	}
	h := harnessWithHomeAndWorkdir(t)
	if err := os.WriteFile(filepath.Join(h.home, "vibest.json"), []byte(`{"defaultVibestAgent":"general","defaultVibestRuntime":"hc"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	routes := map[string]string{
		"GET /api/server/ping":                                      `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":7777,"instance":"inst_doc","capabilities":{"agents":true},"update":{"checked":1,"latest":"99.0.0","checking":false}}`,
		"GET /api/harness":                                          `{"data":[{"harnessId":"claude","binary":"claude","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}},{"harnessId":"pi","binary":"pi","version":"0.1.0","minVersion":"0.2.0","status":{"type":"outdated","message":"pi 0.1.0 is too old (requires >= 0.2.0). Run vibest harness upgrade pi","update":["vibest","harness","upgrade","pi"]},"listing":{"type":"pending"}},{"harnessId":"grok","binary":"grok","status":{"type":"available"},"listing":{"type":"failed","reason":"no_list","message":"grok gave no model list: Error: offline","listedAt":1,"retryAt":30001}},{"harnessId":"agy","binary":"agy","status":{"type":"missing","message":"agy is not on PATH"},"listing":{"type":"pending"}}],"cursor":{}}`,
		"GET /api/harness/pi":                                       "{}",
		"GET /api/harness/claude/model":                             `{"data":[{"modelId":"sonnet","name":"Sonnet","default":true}],"cursor":{}}`,
		"POST /api/experimental/runtime/doctor":                     `{"data":[{"runtime":"hc","status":"online","name":"herdr-core 0.1.22","checks":[]},{"runtime":"rex","status":"offline","reason":"no answer","name":"rex","checks":[{"ok":false,"message":"no Rex server answers","fix":"open Rex"}]}],"cursor":{}}`,
		"GET /api/experimental/server/concurrency":                  `{"max":3,"problems":["rules with harness or agent are not supported yet; it is not applied"],"unsupported":[]}`,
		"GET /api/agent":                                            `{"data":[{"agentId":"general","description":"work","plugin":"builtin","system":""}],"cursor":{},"invalid":[{"agentId":"broken","source":"/tmp/broken.md","error":"unknown key color","plugin":"user"}]}`,
		"GET /api/experimental/codemode/declarations?server=vibest": `{"declarations":"","servers":["vibest"],"toolCount":0,"problems":["codemode.vibest lists \"generate.decisions\", which CodeMode does not offer"]}`,
		"GET /api/plugin":                                           `{"data":[{"pluginId":"vibest.claude","source":"builtin:claude","revision":"1","loadedAt":1,"status":"active","calls":0,"changed":0,"crashed":0,"timedOut":0,"refused":0}],"cursor":{},"problems":["vibest.json key \"logLevel\" is unknown and ignored"]}`,
		"GET /api/mcp":                                              `{"data":[],"cursor":{},"problems":["mcp.json mcpServers.docs is written for another tool; it is not loaded"]}`,
		"GET /api/experimental/server/requests":                     `{"data":[{"method":"POST","route":"/api/inbox/take","status":204,"count":1200},{"method":"GET","route":"/api/session/:id","status":404,"count":3}],"cursor":{}}`,
	}
	startScriptedServer(t, h.home, func(method, path, _ string) (int, string) {
		if body, ok := routes[method+" "+path]; ok {
			return 200, body
		}
		return 404, "{}"
	})
	out := h.run(t, []string{"doctor"}, "PATH=/usr/bin:/bin")
	if out.Code != 1 || h.sentinelRan() {
		t.Fatalf("%+v", out)
	}
	if !strings.HasPrefix(out.Stdout, "vibest doctor\n\nVersion: "+version+"\nvibestd: running "+version+" (pid 7777)\nConfig: ") {
		t.Fatal(out.Stdout)
	}
	for _, want := range []string{
		"\nDefault agent: general · Default harness: not set · Default runtime: herdr-core\n",
		"\nHarnesses\n- claude: ready (1 model, default sonnet)\n- pi: pi 0.1.0 is too old (optional). Fix: vibest harness upgrade pi\n- grok: Error: offline. Fix: run grok once and check that it starts\n- agy: not installed (optional)\n",
		"\nRuntimes\n- herdr-core 0.1.22: online\n- rex: not running (optional)\n",
		"\nAgents: general\n- broken: unknown key color. Fix: fix or remove /tmp/broken.md\n",
		"\nPlugins: 1 built-in\n- vibest.json key \"logLevel\" is unknown and ignored. Fix: edit " + h.home + "/vibest.json\n",
		"\nConcurrency: at most 3 live harness processes in this environment\nConcurrency: rules with harness or agent are not supported yet; it is not applied. Fix: fix the rule in " + h.home + "/vibest.json\n",
		"\nMCP: mcp.json mcpServers.docs is written for another tool; it is not loaded. Fix: edit " + h.home + "/mcp.json\n",
		"\nCodeMode: codemode.vibest lists \"generate.decisions\", which CodeMode does not offer. Fix: fix codemode.vibest in " + h.home + "/vibest.json\n",
	} {
		if !strings.Contains(out.Stdout, want) {
			t.Fatalf("missing %q in\n%s", want, out.Stdout)
		}
	}
	if strings.Contains(out.Stdout, "Requests since") || strings.Count(out.Stdout, "rex") != 1 {
		t.Fatal(out.Stdout)
	}
	if !strings.HasSuffix(out.Stdout, "\n\n✘ 6 issues: grok cannot list its models; agent broken is invalid; vibest.json has problems; a concurrency rule in vibest.json; mcp.json has problems; codemode.vibest has problems. Run the Fix lines above.\n") {
		t.Fatal(out.Stdout)
	}
	if out.Stderr != "Failed: vibest doctor found 6 issues\nvibest 99.0.0 is available (current: "+version+"); upgrade with: vibest upgrade\n" {
		t.Fatalf("%q", out.Stderr)
	}

	verbose := h.run(t, []string{"doctor", "--verbose"}, "PATH=/usr/bin:/bin")
	if !strings.Contains(verbose.Stdout, "\n- rex: not running (optional)\n    ✘ no Rex server answers\n") || !strings.Contains(verbose.Stdout, "\n\nRequests since vibestd started (most frequent)\n   1200  POST /api/inbox/take 204\n      3  GET /api/session/:id 404\n\n✘ 6 issues") {
		t.Fatal(verbose.Stdout)
	}

	asJSON := h.run(t, []string{"doctor", "--json"}, "PATH=/usr/bin:/bin")
	var report struct {
		OK        bool
		Defaults  map[string]*string
		Harnesses []map[string]any
		Runtimes  []map[string]any
		Plugins   struct {
			Yours   []string
			Builtin int
		}
		Issues []doctorIssue
	}
	if err := json.Unmarshal([]byte(asJSON.Stdout), &report); err != nil || asJSON.Code != 1 {
		t.Fatalf("%v %+v", err, asJSON)
	}
	if report.OK || len(report.Issues) != 6 || report.Issues[0] != (doctorIssue{Subject: "grok", Message: "Error: offline", Fix: "run grok once and check that it starts"}) {
		t.Fatalf("%+v", report)
	}
	if *report.Defaults["agent"] != "general" || report.Defaults["harness"] != nil || report.Plugins.Builtin != 1 || len(report.Plugins.Yours) != 0 {
		t.Fatalf("%+v", report)
	}
	if report.Harnesses[0]["defaultModel"] != "sonnet" || report.Harnesses[0]["models"] != float64(1) || report.Harnesses[1]["state"] != "outdated" || report.Harnesses[1]["fix"] != "vibest harness upgrade pi" || report.Runtimes[1]["optional"] != true {
		t.Fatalf("%+v %+v", report.Harnesses, report.Runtimes)
	}
}

func doctorRoutes(version string) map[string]string {
	return map[string]string{
		"GET /api/server/ping":                                      `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":1,"instance":"inst","capabilities":{"agents":true}}`,
		"GET /api/harness":                                          `{"data":[{"harnessId":"pi","binary":"pi","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}}],"cursor":{}}`,
		"GET /api/harness/pi/model":                                 `{"data":[{"modelId":"m","name":"M","default":true}],"cursor":{}}`,
		"POST /api/experimental/runtime/doctor":                     `{"data":[{"runtime":"hc","status":"online","name":"herdr-core 0.1.22","checks":[]}],"cursor":{}}`,
		"GET /api/agent":                                            `{"data":[{"agentId":"general","description":"work","plugin":"builtin","system":""}],"cursor":{},"invalid":[]}`,
		"GET /api/experimental/codemode/declarations?server=vibest": `{"declarations":"","servers":[],"toolCount":0,"problems":[]}`,
		"GET /api/plugin":                                           `{"data":[],"cursor":{},"problems":[]}`,
		"GET /api/mcp":                                              `{"data":[],"cursor":{},"problems":[]}`,
	}
}

func runDoctorAgainst(t *testing.T, routes map[string]string, args ...string) outcome {
	t.Helper()
	h := harnessWithHomeAndWorkdir(t)
	startScriptedServer(t, h.home, func(method, path, _ string) (int, string) {
		if body, ok := routes[method+" "+path]; ok {
			return 200, body
		}
		return 404, "{}"
	})
	out := h.run(t, append([]string{"doctor"}, args...), "PATH=/usr/bin:/bin")
	if h.sentinelRan() {
		t.Fatalf("%+v", out)
	}
	return out
}

func TestDoctorCountsAnUnansweredCheckAsAnIssue(t *testing.T) {
	version, err := packageVersion()
	if err != nil {
		t.Fatal(err)
	}
	out := runDoctorAgainst(t, doctorRoutes(version))
	if out.Code != 1 || !strings.Contains(out.Stdout, "\nConcurrency: not checked: vibestd did not answer the concurrency check. Fix: vibest server restart\n") || !strings.HasSuffix(out.Stdout, "\n\n✘ 1 issue: concurrency not checked. Run the Fix lines above.\n") {
		t.Fatalf("%+v", out)
	}

	routes := doctorRoutes(version)
	routes["GET /api/experimental/server/concurrency"] = `{"max":1,"problems":[],"unsupported":[]}`
	clean := runDoctorAgainst(t, routes)
	if clean.Code != 0 || clean.Stderr != "" || !strings.Contains(clean.Stdout, "\nConcurrency: at most 1 live harness process in this environment\n") || !strings.HasSuffix(clean.Stdout, "\n\n✔ No issues found.\n") {
		t.Fatalf("%+v", clean)
	}

	verbose := runDoctorAgainst(t, routes, "--verbose")
	if verbose.Code != 1 || !strings.Contains(verbose.Stdout, "\nRequests since vibestd started (most frequent)\nnot checked: vibestd did not list recent requests. Fix: vibest server restart\n") || !strings.HasSuffix(verbose.Stdout, "\n\n✘ 1 issue: requests not checked. Run the Fix lines above.\n") {
		t.Fatalf("%+v", verbose)
	}
}

func TestDoctorKeepsTheIssueOfAMissingHarnessThatIsTheSavedDefault(t *testing.T) {
	missing := func(id string) string {
		return `{"harnessId":"` + id + `","binary":"` + id + `","status":{"type":"missing","message":"` + id + ` is not on PATH"},"listing":{"type":"pending"}}`
	}
	routes := map[string]string{
		"/api/harness":          `{"data":[{"harnessId":"pi","binary":"pi","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}},` + missing("claude") + "," + missing("agy") + `],"cursor":{}}`,
		"/api/harness/pi/model": `{"data":[{"modelId":"m","name":"M","default":true}],"cursor":{}}`,
	}
	dir := testkit.TempDir(t)
	client := userClient(startScriptedServer(t, dir, func(_, path, _ string) (int, string) { return 200, routes[path] }))
	report := newDoctorReport(unitHome)
	report.Defaults.Harness = new("claude")
	report.checkHarnesses(client, nil, true)
	if got := strings.Join(report.harnessLines, "\n"); got != "- pi: ready (1 model, default m)\n- claude: not installed. Fix: curl -fsSL https://claude.ai/install.sh | bash\n- agy: not installed (optional)" {
		t.Fatal(got)
	}
	if got := report.verdict(); got != "✘ 1 issue: claude is not installed. Run the Fix lines above." {
		t.Fatal(got)
	}
}

func TestDoctorCountsMissingHarnessesAsOneIssueUntilOneIsInstalled(t *testing.T) {
	row := func(id, status string) string {
		return `{"harnessId":"` + id + `","binary":"` + id + `","status":` + status + `,"listing":{"type":"pending"}}`
	}
	const missing = `{"type":"missing","message":"not on PATH"}`
	const outdated = `{"type":"outdated","message":"pi 0.1.0 is too old","update":["vibest","harness","upgrade","pi"]}`
	const install = "curl -fsSL https://pi.dev/install.sh | sh"
	for _, c := range []struct {
		pi             string
		saved          *string
		lines, verdict string
		issue          doctorIssue
	}{
		{missing, nil, "- pi: not installed. Fix: " + install + "\n- mine: not installed. Fix: install mine so that mine is on PATH", "✘ 1 issue: no coding agent is installed (one is enough). Run the Fix lines above.", doctorIssue{Subject: "harnesses", Message: "no coding agent is installed", Fix: "install one of them"}},
		{missing, new("pi"), "- pi: not installed. Fix: " + install + "\n- mine: not installed (optional)", "✘ 1 issue: pi is not installed. Run the Fix lines above.", doctorIssue{Subject: "pi", Message: "not installed", Fix: install}},
		{outdated, nil, "- pi: pi 0.1.0 is too old. Fix: vibest harness upgrade pi\n- mine: not installed (optional)", "✘ 1 issue: pi is outdated. Run the Fix lines above.", doctorIssue{Subject: "pi", Message: "pi 0.1.0 is too old", Fix: "vibest harness upgrade pi"}},
	} {
		client := userClient(startScriptedServer(t, testkit.TempDir(t), func(_, _, _ string) (int, string) {
			return 200, `{"data":[` + row("pi", c.pi) + "," + row("mine", missing) + `],"cursor":{}}`
		}))
		report := newDoctorReport(unitHome)
		report.Defaults.Harness = c.saved
		report.checkHarnesses(client, nil, true)
		if got := strings.Join(report.harnessLines, "\n"); got != c.lines {
			t.Fatal(got)
		}
		if got := report.verdict(); got != c.verdict {
			t.Fatal(got)
		}
		if len(report.Issues) != 1 || report.Issues[0] != c.issue {
			t.Fatalf("%+v", report.Issues)
		}
	}
}

func TestDoctorSeesAHarnessThatOnlyANewLoginPathHas(t *testing.T) {
	const listing = `,"listing":{"type":"listed","listedAt":1}}],"cursor":{}}`
	for _, before := range []string{notOnPath, outdated} {
		pi := before
		client := userClient(startScriptedServer(t, testkit.TempDir(t), func(_, path, _ string) (int, string) {
			switch path {
			case "/api/harness/pi":
				pi = available
			case "/api/harness/pi/model":
				return 200, `{"data":[{"modelId":"m","name":"M","default":true}],"cursor":{}}`
			}
			return 200, `{"data":[{"harnessId":"pi","binary":"pi","status":` + pi + listing
		}))
		report := newDoctorReport(unitHome)
		report.checkHarnesses(client, nil, true)
		if got := strings.Join(report.harnessLines, "\n"); got != "- pi: ready (1 model, default m)" {
			t.Fatal(got)
		}
	}
}

func TestDoctorCountsAnOutdatedHarnessOnlyWhenItIsTheSavedDefault(t *testing.T) {
	routes := map[string]string{
		"/api/harness":              `{"data":[{"harnessId":"claude","binary":"claude","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}},{"harnessId":"pi","binary":"pi","version":"0.1.0","minVersion":"0.2.0","status":{"type":"outdated","message":"pi 0.1.0 is too old (requires >= 0.2.0). Run vibest harness upgrade pi","update":["vibest","harness","upgrade","pi"]},"listing":{"type":"pending"}}],"cursor":{}}`,
		"/api/harness/claude/model": `{"data":[{"modelId":"m","name":"M","default":true}],"cursor":{}}`,
	}
	dir := testkit.TempDir(t)
	client := userClient(startScriptedServer(t, dir, func(_, path, _ string) (int, string) { return 200, routes[path] }))
	for _, c := range []struct {
		saved         *string
		line, verdict string
	}{
		{nil, "- pi: pi 0.1.0 is too old (optional). Fix: vibest harness upgrade pi", "✔ No issues found."},
		{new("pi"), "- pi: pi 0.1.0 is too old (requires >= 0.2.0). Run vibest harness upgrade pi. Fix: vibest harness upgrade pi", "✘ 1 issue: pi is outdated. Run the Fix lines above."},
	} {
		report := newDoctorReport(unitHome)
		report.Defaults.Harness = c.saved
		report.checkHarnesses(client, nil, true)
		if got := strings.Join(report.harnessLines, "\n"); got != "- claude: ready (1 model, default m)\n"+c.line {
			t.Fatal(got)
		}
		if got := report.verdict(); got != c.verdict {
			t.Fatal(got)
		}
	}
}

func TestDoctorNotesTestBuiltins(t *testing.T) {
	if got := testBuiltinsNote(""); got != nil {
		t.Fatal(got)
	}
	if got := testBuiltinsNote("/tmp/w"); len(got) != 1 || !strings.HasPrefix(got[0], "Note: VIBEST_TEST_BUILTINS is set") {
		t.Fatal(got)
	}
}

func TestDoctorSaysOnceWhatHelpsAHarnessThatDoesNotStart(t *testing.T) {
	const help = "If node -v is below 22.19, update Node.js first: https://nodejs.org. Then run vibest again"
	const pi = `{"harnessId":"pi","binary":"pi","minVersion":"0.2.0","status":{"type":"outdated","message":"pi does not start. ` + help + `","update":["vibest","harness","upgrade","pi"]},"listing":{"type":"pending"}}`
	const claude = `{"harnessId":"claude","binary":"claude","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}}`
	for _, c := range []struct{ rows, lines, verdict string }{
		{pi, "- pi: does not start. Fix: " + help, "✘ 1 issue: pi does not start. Run the Fix lines above."},
		{claude + "," + pi, "- claude: ready (1 model, default m)\n- pi: does not start (optional). Fix: " + help, "✔ No issues found."},
	} {
		client := userClient(startScriptedServer(t, testkit.TempDir(t), func(_, path, _ string) (int, string) {
			if path == "/api/harness/claude/model" {
				return 200, `{"data":[{"modelId":"m","name":"M","default":true}],"cursor":{}}`
			}
			return 200, `{"data":[` + c.rows + `],"cursor":{}}`
		}))
		report := newDoctorReport(unitHome)
		report.checkHarnesses(client, nil, true)
		if got := strings.Join(report.harnessLines, "\n"); got != c.lines {
			t.Fatal(got)
		}
		if got := report.verdict(); got != c.verdict {
			t.Fatal(got)
		}
	}
}
