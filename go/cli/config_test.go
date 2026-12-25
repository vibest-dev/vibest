package cli

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
)

const setOne = "maxMessagesPerTurn    3\nSet a default: vibest config set <key> <value>"

func TestConfigShowsMessageLimitAndNamesInvalidValues(t *testing.T) {
	home := testkit.TempDir(t)
	for _, value := range []string{"5", "0", "-1", "1.5", "\"3\"", "null", "true"} {
		if err := os.WriteFile(filepath.Join(home, "vibest.json"), []byte(`{"maxMessagesPerTurn":`+value+`}`), 0o600); err != nil {
			t.Fatal(err)
		}
		want := "maxMessagesPerTurn    3 (invalid value; expected a positive integer)"
		if value == "5" {
			want = "maxMessagesPerTurn    5"
		}
		if got := configLines(home)[4]; got != want {
			t.Fatalf("%s: %q", value, got)
		}
	}
}

func configServer(t *testing.T, dir string) string {
	return startScriptedServer(t, dir, func(_, path, _ string) (int, string) {
		switch path {
		case "/api/agent":
			return 200, agentPage
		case "/api/harness":
			return 200, `{"data":[` + harnessRow("claude", `{"type":"missing","message":"claude is not on PATH"}`) + "," + harnessRow("pi", available) + `],"cursor":{}}`
		}
		return 404, "{}"
	})
}

func configPing() api.PingResult {
	ping := samplePing("")
	ping.Runtimes = []api.ServerRuntime{{Kind: "hc", Status: "offline"}, {Kind: "rex", Status: "online"}}
	return ping
}

func TestConfigSetSavesEachKeyKeepsTheOthersAndRefusesUnknownValues(t *testing.T) {
	dir := testkit.TempDir(t)
	client := userClient(configServer(t, dir))
	home := hostEnvIn(dir, "").Home
	config := filepath.Join(home, "vibest.json")
	defaultsIn := "Defaults (" + configShown(home) + "):\n"
	if got := strings.Join(configLines(home), "\n"); got != defaultsIn+"defaultVibestAgent    not set\ndefaultVibestHarness  not set\ndefaultVibestRuntime  not set\n"+setOne {
		t.Fatalf("missing file: %q", got)
	}
	ui := newScriptedUI(false, "")
	if err := setDefault(client, configPing(), ui, home, "defaultVibestHarness", "claude"); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(config); string(data) != "{\n  \"defaultVibestHarness\": \"claude\"\n}\n" {
		t.Fatalf("created %q", data)
	}
	if got := strings.Join(configLines(home), "\n"); got != defaultsIn+"defaultVibestAgent    not set\ndefaultVibestHarness  claude\ndefaultVibestRuntime  not set\n"+setOne {
		t.Fatalf("only the harness saved: %q", got)
	}
	if err := os.WriteFile(config, []byte(`{"logLevel":"debug","defaultVibestHarness":"claude"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, set := range [][2]string{{"defaultVibestAgent", "reviewer"}, {"defaultVibestHarness", "pi"}, {"defaultVibestRuntime", "hc"}} {
		if err := setDefault(client, configPing(), ui, home, set[0], set[1]); err != nil {
			t.Fatalf("%v: %v", set, err)
		}
		if want := set[0] + ": " + set[1] + " (saved in " + configShown(home) + ")"; ui.stdout[len(ui.stdout)-1] != want {
			t.Fatalf("stdout %q", ui.stdout)
		}
	}
	saved := "{\n  \"logLevel\": \"debug\",\n  \"defaultVibestHarness\": \"pi\",\n  \"defaultVibestAgent\": \"reviewer\",\n  \"defaultVibestRuntime\": \"hc\"\n}\n"
	if data, _ := os.ReadFile(config); string(data) != saved {
		t.Fatalf("saved %q", data)
	}
	if got := strings.Join(configLines(home), "\n"); got != defaultsIn+"defaultVibestAgent    reviewer\ndefaultVibestHarness  pi\ndefaultVibestRuntime  hc\n"+setOne {
		t.Fatalf("shown %q", got)
	}
	for _, refused := range [][3]string{
		{"defaultVibestAgent", "nosuch", "unknown defaultVibestAgent nosuch; one of: reviewer, general, coordinator"},
		{"defaultVibestHarness", "nosuch", "unknown defaultVibestHarness nosuch; one of: claude, pi"},
		{"defaultVibestRuntime", "nosuch", "unknown defaultVibestRuntime nosuch; one of: hc, rex"},
	} {
		if err := setDefault(client, configPing(), ui, home, refused[0], refused[1]); err == nil || err.Error() != "InvalidInput: "+refused[2] {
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
	if got := configLines(home)[1]; got != "defaultVibestAgent    general" {
		t.Fatalf("shown %q", got)
	}
	err := setDefault(client, configPing(), newScriptedUI(false, ""), home, "defaultVibestHarness", "pi")
	if err == nil || !strings.Contains(err.Error(), "has comments or is not plain JSON, so vibest config set cannot save defaultVibestHarness there") {
		t.Fatalf("commented: %v", err)
	}
	if data, _ := os.ReadFile(config); string(data) != commented {
		t.Fatalf("changed %q", data)
	}
}
