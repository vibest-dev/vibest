package cli

import (
	"archive/tar"
	"compress/gzip"
	"os"
	"os/user"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func writeTree(t *testing.T, root string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func readText(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func syncOnce(t *testing.T, shipped, home string) []string {
	t.Helper()
	var said []string
	if err := syncHerdrApp(shipped, home, func(line string) { said = append(said, line) }); err != nil {
		t.Fatal(err)
	}
	return said
}

func TestSyncHerdrAppReplacesVibestItemsWholeAndLeavesTheRest(t *testing.T) {
	home, first, second := t.TempDir(), t.TempDir(), t.TempDir()
	keys := `{"layout:vibest":{"ctrl-tab":"vibest-sidebar.switch","cmd-t":"vibest-topbar.new"}}`
	writeTree(t, first, map[string]string{
		"keys.json":                   keys,
		"layouts/vibest.json":         "layout 1",
		"themes/vibest-dark.json":     "dark 1",
		"mods/vibest-sidebar/main.js": "sidebar 1",
		"mods/vibest-sidebar/old.svg": "icon",
		"mods/vibest-topbar/main.js":  "topbar 1",
		"mods/vibest-gone/main.js":    "gone 1",
	})
	writeTree(t, home, map[string]string{
		"settings.json":            `{"theme":"mine"}`,
		"keys.json":                `{"global":{"ctrl-tab":"tab.next"},"layout:vibest":{"cmd-t":"terminal"}}`,
		"mods/notes/main.js":       "the person's own mod",
		"mods/vibest-mine/main.js": "a vibest-named mod vibest never installed",
	})

	said := syncOnce(t, first, home)
	if readText(t, filepath.Join(home, "mods/vibest-sidebar/main.js")) != "sidebar 1" || readText(t, filepath.Join(home, "layouts/vibest.json")) != "layout 1" {
		t.Fatalf("the first sync did not install the tree; said %q", said)
	}
	wantKeys := "{\n  \"global\": {\n    \"ctrl-tab\": \"tab.next\"\n  },\n  \"layout:vibest\": {\n    \"cmd-t\": \"terminal\",\n    \"ctrl-tab\": \"vibest-sidebar.switch\"\n  }\n}\n"
	if got := readText(t, filepath.Join(home, "keys.json")); got != wantKeys {
		t.Fatalf("keys.json = %q, want %q", got, wantKeys)
	}
	if !reflect.DeepEqual(said, []string{"kept your own binding for layout:vibest cmd-t; vibest's is in its keys.json"}) {
		t.Fatalf("said %q", said)
	}

	writeTree(t, home, map[string]string{"mods/vibest-sidebar/main.js": "sidebar 1, edited", "mods/vibest-sidebar/extra.js": "added"})
	writeTree(t, second, map[string]string{
		"keys.json":                   keys,
		"layouts/vibest.json":         "layout 2",
		"themes/vibest-dark.json":     "dark 1",
		"mods/vibest-sidebar/main.js": "sidebar 2",
		"mods/vibest-topbar/main.js":  "topbar 2",
	})
	syncOnce(t, second, home)

	found, _ := os.ReadDir(filepath.Join(home, "mods/vibest-sidebar"))
	if readText(t, filepath.Join(home, "mods/vibest-sidebar/main.js")) != "sidebar 2" || len(found) != 1 {
		t.Fatalf("the edited sidebar was not replaced whole: %v", found)
	}
	if readText(t, filepath.Join(home, "mods/vibest-topbar/main.js")) != "topbar 2" || readText(t, filepath.Join(home, "layouts/vibest.json")) != "layout 2" {
		t.Fatal("a mod or layout was not updated")
	}
	if _, err := os.Stat(filepath.Join(home, "mods/vibest-gone")); !os.IsNotExist(err) {
		t.Fatal("the mod vibest no longer ships was not removed")
	}
	if readText(t, filepath.Join(home, "settings.json")) != `{"theme":"mine"}` || readText(t, filepath.Join(home, "mods/notes/main.js")) != "the person's own mod" || readText(t, filepath.Join(home, "mods/vibest-mine/main.js")) != "a vibest-named mod vibest never installed" {
		t.Fatal("settings.json or a mod vibest did not install was touched")
	}
	if strays, _ := filepath.Glob(filepath.Join(home, "*", ".vibest-*")); len(strays) > 0 {
		t.Fatalf("staging folders were left behind: %v", strays)
	}
}

func TestSyncHerdrAppWithoutKeysJSONSaysToOpenHerdrAppFirst(t *testing.T) {
	home, shipped := t.TempDir(), t.TempDir()
	writeTree(t, shipped, map[string]string{"keys.json": "{}", "mods/vibest-feed/main.js": "feed"})
	said := syncOnce(t, shipped, home)
	if len(said) != 1 || !strings.HasPrefix(said[0], "no "+filepath.Join(home, "keys.json")+" yet: open herdr-app once") {
		t.Fatalf("said %q", said)
	}
	if _, err := os.Stat(filepath.Join(home, "keys.json")); !os.IsNotExist(err) {
		t.Fatal("keys.json was created")
	}
}

func TestHerdrAppInstalledByRecordOrVibestMods(t *testing.T) {
	home := t.TempDir()
	if herdrAppInstalled(home) {
		t.Fatal("an empty home counts as installed")
	}
	writeTree(t, home, map[string]string{"mods/vibest-sidebar/main.js": "x"})
	if !herdrAppInstalled(home) {
		t.Fatal("vibest-* mods do not count as installed")
	}
}

const shippedKeys = `{"layout:vibest":{"ctrl-tab":"vibest-sidebar.switch","ctrl-9":"vibest-sidebar.project:9","cmd-d":"terminal"}}`

func TestMergeKeys(t *testing.T) {
	mods := []string{"vibest-sidebar", "vibest-topbar"}
	for _, c := range []struct{ name, mine, give, want, kept string }{
		{
			"adds vibest's sections and keys without replacing a binding to an action that exists",
			`{"global":{"ctrl-tab":"tab.next"},"layout:vibest":{"ctrl-tab":"tab.next"}}`,
			`{"layout:vibest":{"ctrl-tab":"vibest-sidebar.recent","ctrl-1":"x"}}`,
			`{"global":{"ctrl-tab":"tab.next"},"layout:vibest":{"ctrl-tab":"tab.next","ctrl-1":"x"}}`,
			"layout:vibest ctrl-tab",
		},
		{
			"replaces the previous shipped keys whose mod is no longer shipped",
			`{"layout:vibest":{"ctrl-tab":"vibest-projects.switch","ctrl-9":{"command":"vibest-projects.project:9"},"cmd-d":"terminal"}}`,
			shippedKeys, shippedKeys, "",
		},
		{
			"drops a binding to a missing vibest mod when the shipped keys have none",
			`{"layout:vibest":{"ctrl-0":"vibest-projects.extra","ctrl-9":"terminal"}}`,
			`{"layout:vibest":{"ctrl-9":"vibest-sidebar.project:9"}}`,
			`{"layout:vibest":{"ctrl-9":"terminal"}}`,
			"layout:vibest ctrl-9",
		},
		{
			"keeps herdr bindings and mods vibest does not own",
			`{"layout:win98":{"f6":"win98.start","ctrl-1":"unknown-mod.go"}}`,
			shippedKeys,
			`{"layout:win98":{"f6":"win98.start","ctrl-1":"unknown-mod.go"},"layout:vibest":{"ctrl-tab":"vibest-sidebar.switch","ctrl-9":"vibest-sidebar.project:9","cmd-d":"terminal"}}`,
			"",
		},
	} {
		got, kept, err := mergeKeys([]byte(c.mine), []byte(c.give), mods)
		if err != nil || string(got) != c.want || strings.Join(kept, ",") != c.kept {
			t.Errorf("%s: got %s kept %q err %v", c.name, got, kept, err)
		}
	}
}

func TestGoTestsNeverSeeTheRealHome(t *testing.T) {
	real, err := user.Current()
	if err != nil {
		t.Fatal(err)
	}
	home, _ := os.UserHomeDir()
	if home == real.HomeDir || herdrAppHome() == filepath.Join(real.HomeDir, ".config", "herdr-app") {
		t.Fatalf("HOME is the real home %s: TestMain must isolate it", real.HomeDir)
	}
}

func TestInstallHerdrAppUnpacksTheFetchedAssetForThisVersion(t *testing.T) {
	home := t.TempDir()
	var asked string
	fetch := func(name, dest string) error {
		asked = name
		file, err := os.Create(dest)
		if err != nil {
			return err
		}
		defer file.Close()
		zipped := gzip.NewWriter(file)
		archive := tar.NewWriter(zipped)
		for name, text := range map[string]string{"keys.json": "{}", "mods/vibest-feed/main.js": "feed"} {
			if err := archive.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(text)), Typeflag: tar.TypeReg}); err != nil {
				return err
			}
			if _, err := archive.Write([]byte(text)); err != nil {
				return err
			}
		}
		if err := archive.Close(); err != nil {
			return err
		}
		return zipped.Close()
	}
	if err := installHerdrApp(home, fetch); err != nil {
		t.Fatal(err)
	}
	if asked != "vibest-herdr-app-"+Version+".tar.gz" || readText(t, filepath.Join(home, "mods/vibest-feed/main.js")) != "feed" || !herdrAppInstalled(home) {
		t.Fatalf("asked for %q; the asset was not installed", asked)
	}
}
