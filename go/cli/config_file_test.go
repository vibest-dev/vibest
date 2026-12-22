package cli

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func TestSavedSettingReadsEachDefaultOnItsOwn(t *testing.T) {
	dir := testkit.TempDir(t)
	home := filepath.Join(dir, ".vibest")
	if err := os.MkdirAll(home, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, "vibest.json"), []byte(`{"defaultVibestRuntime":"rex","defaultVibestHarness":42}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if saved(t, home, "defaultVibestRuntime") != "rex" {
		t.Fatal("defaultVibestRuntime")
	}
	if text, ok := setting(savedDefaults(home).DefaultVibestHarness); ok || text != "" {
		t.Fatalf("defaultVibestHarness %q %v", text, ok)
	}
}

func TestJSONCReadsCommentsAndTrailingCommasAndSaveRefusesNonPlainJSON(t *testing.T) {
	dir := testkit.TempDir(t)
	home := filepath.Join(dir, ".vibest")
	if err := os.MkdirAll(home, 0o755); err != nil {
		t.Fatal(err)
	}
	config := filepath.Join(home, "vibest.json")
	jsonc := "// mine\n{ \"url\": \"https://a//b/*c*/\", \"defaultVibestRuntime\": \"rex\", /* agent */ \"defaultVibestHarness\": \"pi\", }\n"
	if err := os.WriteFile(config, []byte(jsonc), 0o644); err != nil {
		t.Fatal(err)
	}
	stripped, ok := stripJSONC(jsonc)
	if !ok {
		t.Fatal("strip jsonc")
	}
	parsed, err := sock.ParseJSON([]byte(stripped))
	if err != nil {
		t.Fatalf("parse stripped %q: %v", stripped, err)
	}
	if url, _ := parsed.(*sock.Object).Get("url"); url != "https://a//b/*c*/" {
		t.Fatalf("url %v", url)
	}
	if saved(t, home, "defaultVibestRuntime") != "rex" || saved(t, home, "defaultVibestHarness") != "pi" {
		t.Fatal("saved settings not read")
	}
	ui := newScriptedUI(true, "")
	if err := saveDefaults(home, api.ConfigDefaults{DefaultVibestRuntime: new("hc")}, ui); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(config); string(data) != jsonc {
		t.Fatalf("jsonc changed: %q", data)
	}
	if !anyLine(ui.stderr, func(line string) bool { return strings.Contains(line, "is not plain JSON, so it was left as it is") }) {
		t.Fatalf("stderr %q", ui.stderr)
	}
	plain := filepath.Join(dir, "plain")
	if err := os.MkdirAll(plain, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(plain, "vibest.json"), []byte(`{"plugins":["-vibest.idle-stop"],"logLevel":"debug"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := saveDefaults(plain, api.ConfigDefaults{DefaultVibestRuntime: new("rex")}, ui); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(filepath.Join(plain, "vibest.json"))
	want := "{\n  \"plugins\": [\n    \"-vibest.idle-stop\"\n  ],\n  \"logLevel\": \"debug\",\n  \"defaultVibestRuntime\": \"rex\"\n}\n"
	if string(data) != want {
		t.Fatalf("saved %q", data)
	}
}
