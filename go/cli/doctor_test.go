package cli

import (
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

func sectionFindings(sections []doctorSection) []update.Finding {
	var all []update.Finding
	for _, section := range sections {
		all = append(all, section.Findings...)
	}
	return all
}

func TestDoctorFormattingAndVerdictMatchTypescriptUnitTests(t *testing.T) {
	hcOnline := api.RuntimeCheck{Runtime: "hc", Status: "online", Name: "herdr-core 0.1.22", Checks: []api.RuntimeCheckChecksItem{}}
	herdrMissing := api.RuntimeCheck{Runtime: "herdr", Status: "blocked", Reason: new("herdr is not installed"), Name: "herdr", Checks: []api.RuntimeCheckChecksItem{{Message: "herdr is not on PATH", Fix: new("install herdr: https://herdr.dev")}}}
	hcOffline := api.RuntimeCheck{Runtime: "hc", Status: "offline", Reason: new("no herdr-core answers"), Name: "herdr-core", Checks: []api.RuntimeCheckChecksItem{{Message: "herdr-core is not running", Fix: new("hc server start")}}}

	sections := runtimeSections([]api.RuntimeCheck{hcOnline, herdrMissing}, 0)
	if got := doctorVerdict(sectionFindings(sections)); got != "Ready." {
		t.Fatal(got)
	}
	if sections[0].Title != "Runtime: herdr-core 0.1.22 (where agents run)" {
		t.Fatal(sections[0].Title)
	}
	if marks := sections[1].Findings; len(marks) != 2 || marks[0].Mark != update.MarkNote || marks[1].Mark != update.MarkNote {
		t.Fatalf("%+v", marks)
	}
	allOffline := sectionFindings(runtimeSections([]api.RuntimeCheck{hcOffline, herdrMissing}, 0))
	if got := doctorVerdict(allOffline); got != "4 problems; run the fix lines above." {
		t.Fatal(got)
	}
	hookMissing := api.RuntimeCheck{Runtime: "herdr", Status: "online", Name: "herdr 0.9.5", Checks: []api.RuntimeCheckChecksItem{{Subject: new("pi"), Message: "herdr cannot see its state", Fix: new("herdr integration install pi")}}}
	mixed := sectionFindings(runtimeSections([]api.RuntimeCheck{hcOffline, hookMissing}, 6))
	problems := 0
	for _, finding := range mixed {
		if finding.Mark == update.MarkProblem {
			problems++
		}
	}
	if problems != 3 || mixed[2].Text != "pi      herdr cannot see its state" {
		t.Fatalf("%d %q", problems, mixed[2].Text)
	}

	for _, c := range [][3]string{
		{"agy model discovery failed: agy gave no model list: Error: Please sign in to view available models. Launch the CLI without arguments to sign in.", "Error: Please sign in to view available models. Launch the CLI without arguments to sign in."},
		{"agy model discovery failed: agyx did not list its models: Error: timed out", "Error: timed out"},
		{"agy is not on PATH", "agy is not on PATH"},
	} {
		if got := plainHarnessProblem("agy", c[0]); got != c[1] {
			t.Fatalf("%q -> %q", c[0], got)
		}
	}

	if doctorVerdict(nil) != "Ready." {
		t.Fatal("empty verdict")
	}
	if got := doctorVerdict([]update.Finding{{Mark: update.MarkProblem, Text: "agy is not on PATH"}}); got != "1 problem." {
		t.Fatal(got)
	}
	if got := doctorVerdict([]update.Finding{{Mark: update.MarkProblem, Text: "running an older build", Fix: "vibest server restart"}}); got != "1 problem; run the fix lines above." {
		t.Fatal(got)
	}

	listed := agentDefinitionFindings(&api.AgentListResponse{Invalid: []api.AgentPageInvalidItem{{Source: "/a", Error: "e", Plugin: "p"}}})
	if listed[1].Text != "/a: e" || listed[1].Fix != "fix or remove /a" {
		t.Fatalf("%+v", listed)
	}

	rendered := renderReport("1.2.3", sections)
	if !strings.HasPrefix(rendered, "vibest 1.2.3\n\nRuntime: herdr-core 0.1.22") || !strings.HasSuffix(rendered, "\n\nReady.") {
		t.Fatal(rendered)
	}
}

func TestDoctorQueriesServerFormatsAllSectionsAndEmitsUpdateNotice(t *testing.T) {
	version, err := packageVersion()
	if err != nil {
		t.Fatal(err)
	}
	h := harnessWithHomeAndWorkdir(t)
	routes := map[string]string{
		"GET /api/server/ping":                                      `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":7777,"instance":"inst_doc","capabilities":{"agents":true},"update":{"checked":1,"latest":"99.0.0","checking":false}}`,
		"GET /api/harness":                                          `{"data":[{"harnessId":"claude","binary":"claude","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}},{"harnessId":"pi","binary":"pi","version":"0.1.0","minVersion":"0.2.0","status":{"type":"outdated","message":"pi 0.1.0 is too old (requires >= 0.2.0). Run pi update","update":["pi","update"]},"listing":{"type":"pending"}},{"harnessId":"grok","binary":"grok","status":{"type":"available"},"listing":{"type":"failed","reason":"no_list","message":"grok gave no model list: Error: offline","listedAt":1,"retryAt":30001}}],"cursor":{}}`,
		"GET /api/harness/claude/model":                             `{"data":[{"modelId":"sonnet","name":"Sonnet","default":true}],"cursor":{}}`,
		"POST /api/experimental/runtime/doctor":                     `{"data":[{"runtime":"hc","status":"online","name":"herdr-core 0.1.22","checks":[]}],"cursor":{}}`,
		"GET /api/experimental/server/concurrency":                  `{"max":3,"problems":["rules with harness or agent are not supported yet; it is not applied"],"unsupported":[]}`,
		"GET /api/agent":                                            `{"data":[{"agentId":"general","description":"work","plugin":"builtin","system":""}],"cursor":{},"invalid":[{"agentId":"broken","source":"/tmp/broken.md","error":"unknown key color","plugin":"user"}]}`,
		"GET /api/experimental/codemode/declarations?server=vibest": `{"declarations":"","servers":["vibest"],"toolCount":0,"problems":["codemode.vibest lists \"generate.decisions\", which CodeMode does not offer"]}`,
		"GET /api/plugin":                                           `{"data":[{"pluginId":"vibest.claude","source":"builtin","revision":"1","loadedAt":1,"status":"active","calls":0,"changed":0,"crashed":0,"timedOut":0,"refused":0}],"cursor":{},"problems":["vibest.json key \"logLevel\" is unknown and ignored"]}`,
		"GET /api/mcp":                                              `{"data":[],"cursor":{},"problems":["mcp.json mcpServers.docs is written for another tool; it is not loaded"]}`,
		"GET /api/experimental/server/requests":                     `{"data":[{"method":"POST","route":"/api/inbox/take","status":204,"count":1200},{"method":"GET","route":"/api/session/:id","status":404,"count":3}],"cursor":{}}`,
	}
	startOnboardServer(t, h.home, func(method, path, _ string) (int, string) {
		if body, ok := routes[method+" "+path]; ok {
			return 200, body
		}
		return 404, "{}"
	})
	out := h.run(t, []string{"doctor"}, "PATH=/usr/bin:/bin")
	if out.Code != 0 || h.sentinelRan() {
		t.Fatalf("%+v", out)
	}
	if !strings.HasPrefix(out.Stdout, "vibest "+version+"\n\nBackground service (vibestd)\n") {
		t.Fatal(out.Stdout)
	}
	for _, want := range []string{
		"  ✓ running " + version + " (pid 7777)",
		"  ✓ claude  1 models, default sonnet",
		"  ✗ grok    Error: offline",
		"  ✗ pi      pi 0.1.0 is too old (requires >= 0.2.0). Run pi update",
		"      fix: pi update",
		"Runtime: herdr-core 0.1.22 (where agents run)\n  ✓ online",
		"Concurrency (vibest.json)\n  ✓ at most 3 live harness processes in this environment\n  ✗ rules with harness or agent are not supported yet; it is not applied\n      fix: fix the rule in " + h.home + "/vibest.json",
		"Agent definitions\n  ✓ general\n  ✗ broken: unknown key color\n      fix: fix or remove /tmp/broken.md",
		"Plugins\n  ✓ active: vibest.claude\n  ✗ vibest.json key \"logLevel\" is unknown and ignored",
		"MCP servers (mcp.json)\n  ✗ mcp.json mcpServers.docs is written for another tool; it is not loaded\n      fix: edit " + h.home + "/mcp.json",
		"CodeMode (vibest.json)\n  ✗ codemode.vibest lists \"generate.decisions\", which CodeMode does not offer\n",
		"Requests since vibestd started (most frequent)\n  ·    1200  POST /api/inbox/take 204\n  ·       3  GET /api/session/:id 404",
	} {
		if !strings.Contains(out.Stdout, want) {
			t.Fatalf("missing %q in\n%s", want, out.Stdout)
		}
	}
	if !strings.HasSuffix(out.Stdout, "\n\n7 problems; run the fix lines above.\n") {
		t.Fatal(out.Stdout)
	}
	if out.Stderr != "vibest 99.0.0 is available (current: "+version+"); upgrade with: vibest upgrade\n" {
		t.Fatalf("%q", out.Stderr)
	}
}

func TestDoctorDoesNotSayReadyWhenACheckDidNotAnswer(t *testing.T) {
	version, err := packageVersion()
	if err != nil {
		t.Fatal(err)
	}
	h := harnessWithHomeAndWorkdir(t)
	routes := map[string]string{
		"GET /api/server/ping":                                      `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":1,"instance":"inst","capabilities":{"agents":true}}`,
		"GET /api/harness":                                          `{"data":[{"harnessId":"pi","binary":"pi","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}}],"cursor":{}}`,
		"GET /api/harness/pi/model":                                 `{"data":[{"modelId":"m","name":"M","default":true}],"cursor":{}}`,
		"POST /api/experimental/runtime/doctor":                     `{"data":[{"runtime":"hc","status":"online","name":"herdr-core 0.1.22","checks":[]}],"cursor":{}}`,
		"GET /api/agent":                                            `{"data":[{"agentId":"general","description":"work","plugin":"builtin","system":""}],"cursor":{},"invalid":[]}`,
		"GET /api/experimental/codemode/declarations?server=vibest": `{"declarations":"","servers":[],"toolCount":0,"problems":[]}`,
		"GET /api/plugin":                                           `{"data":[],"cursor":{},"problems":[]}`,
		"GET /api/mcp":                                              `{"data":[],"cursor":{},"problems":[]}`,
		"GET /api/experimental/server/requests":                     `{"data":[],"cursor":{}}`,
	}
	startOnboardServer(t, h.home, func(method, path, _ string) (int, string) {
		if body, ok := routes[method+" "+path]; ok {
			return 200, body
		}
		return 404, "{}"
	})
	out := h.run(t, []string{"doctor"}, "PATH=/usr/bin:/bin")
	if out.Code != 0 || h.sentinelRan() {
		t.Fatalf("%+v", out)
	}
	if strings.Contains(out.Stdout, "Ready.") || !strings.Contains(out.Stdout, "not checked: vibestd did not answer the concurrency check") {
		t.Fatal(out.Stdout)
	}
}

func TestDoctorNotesTestBuiltins(t *testing.T) {
	if got := testBuiltinsFindings(""); got != nil {
		t.Fatal(got)
	}
	got := testBuiltinsFindings("/tmp/w")
	if len(got) != 1 || got[0].Mark != update.MarkNote || !strings.Contains(got[0].Text, "VIBEST_TEST_BUILTINS is set") {
		t.Fatal(got)
	}
}
