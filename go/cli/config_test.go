package cli

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
)

const setOne = "Set one: vibest config set <agent|harness|runtime> <value>"

func configServer(t *testing.T, dir string) string {
	return startScriptedServer(t, dir, func(_, path, _ string) (int, string) {
		switch path {
		case "/api/agent":
			return 200, agentPage
		case "/api/harness":
			return 200, `{"data":[` + harnessRow("claude", `{"type":"missing","message":"claude is not on PATH"}`) + "," + harnessRow("pi", available) + `],"cursor":{}}`
		case "/api/experimental/runtime/doctor":
			return 200, `{"data":[{"runtime":"hc","status":"offline","name":"hc","checks":[]},{"runtime":"rex","status":"online","name":"rex","checks":[]}],"cursor":{}}`
		}
		return 404, "{}"
	})
}

func TestConfigSetSavesEachKeyKeepsTheOthersAndRefusesUnknownValues(t *testing.T) {
	dir := testkit.TempDir(t)
	client := userClient(configServer(t, dir))
	home := hostEnvIn(dir, "").Home
	config := filepath.Join(home, "vibest.json")
	defaultsIn := "Defaults (" + configShown(home) + "):\n"
	if got := strings.Join(configLines(home), "\n"); got != defaultsIn+"agent    general (default)\nharness  not set\nruntime  not set\n"+setOne {
		t.Fatalf("missing file: %q", got)
	}
	ui := newScriptedUI(false, "")
	if err := setDefault(client, ui, home, "harness", "claude"); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(config); string(data) != "{\n  \"defaultVibestHarness\": \"claude\"\n}\n" {
		t.Fatalf("created %q", data)
	}
	if got := strings.Join(configLines(home), "\n"); got != defaultsIn+"agent    general (default)\nharness  claude\nruntime  not set\n"+setOne {
		t.Fatalf("only the harness saved: %q", got)
	}
	if err := os.WriteFile(config, []byte(`{"logLevel":"debug","defaultVibestHarness":"claude"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, set := range [][2]string{{"agent", "reviewer"}, {"harness", "pi"}, {"runtime", "hc"}} {
		if err := setDefault(client, ui, home, set[0], set[1]); err != nil {
			t.Fatalf("%v: %v", set, err)
		}
		if want := "Default " + set[0] + ": " + set[1] + " (saved in " + configShown(home) + ")"; ui.stdout[len(ui.stdout)-1] != want {
			t.Fatalf("stdout %q", ui.stdout)
		}
	}
	saved := "{\n  \"logLevel\": \"debug\",\n  \"defaultVibestHarness\": \"pi\",\n  \"defaultVibestAgent\": \"reviewer\",\n  \"defaultVibestRuntime\": \"hc\"\n}\n"
	if data, _ := os.ReadFile(config); string(data) != saved {
		t.Fatalf("saved %q", data)
	}
	if got := strings.Join(configLines(home), "\n"); got != defaultsIn+"agent    reviewer\nharness  pi\nruntime  hc\n"+setOne {
		t.Fatalf("shown %q", got)
	}
	for _, refused := range [][3]string{
		{"agent", "nosuch", "unknown agent nosuch; one of: reviewer, general, coordinator"},
		{"harness", "nosuch", "unknown harness nosuch; one of: claude, pi"},
		{"runtime", "nosuch", "unknown runtime nosuch; one of: hc, rex"},
	} {
		if err := setDefault(client, ui, home, refused[0], refused[1]); err == nil || err.Error() != "InvalidInput: "+refused[2] {
			t.Fatalf("%v: %v", refused, err)
		}
	}
	if data, _ := os.ReadFile(config); string(data) != saved {
		t.Fatalf("a refused value changed the file: %q", data)
	}
}

func TestConfigReadsAFileWithCommentsAndConfigSetLeavesItAsItIs(t *testing.T) {
	dir := testkit.TempDir(t)
	client := userClient(configServer(t, dir))
	home := hostEnvIn(dir, "").Home
	commented := "// mine\n{ \"defaultVibestAgent\": \"general\" }\n"
	config := filepath.Join(home, "vibest.json")
	if err := os.MkdirAll(home, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(config, []byte(commented), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := configLines(home)[1]; got != "agent    general" {
		t.Fatalf("shown %q", got)
	}
	err := setDefault(client, newScriptedUI(false, ""), home, "harness", "pi")
	if err == nil || !strings.Contains(err.Error(), "has comments or is not plain JSON, so vibest config set cannot save the default harness there") {
		t.Fatalf("commented: %v", err)
	}
	if data, _ := os.ReadFile(config); string(data) != commented {
		t.Fatalf("changed %q", data)
	}
}
