package cli

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/update"
)

func TestAnEnvironmentKeepsOneVibestInstall(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	home := filepath.Join(root, "home")
	installed := filepath.Join(home, ".local/bin/vibest")
	version := filepath.Join(home, ".local/share/vibest/versions/1.0.0/bin/vibest")
	bun := filepath.Join(home, ".bun/install/global/node_modules/@vibest/cli/bin/vibest")
	bunLink := filepath.Join(home, ".bun/bin/vibest")
	alias := filepath.Join(root, "alias/vibest")
	copied := filepath.Join(root, "opt/vibest")
	for _, file := range []string{version, bun, copied} {
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for link, to := range map[string]string{installed: version, bunLink: "../install/global/node_modules/@vibest/cli/bin/vibest", alias: installed} {
		if err := os.MkdirAll(filepath.Dir(link), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(to, link); err != nil {
			t.Fatal(err)
		}
	}
	at := func(dirs ...string) there {
		command := exec.Command("sh", "-c", pathVibests)
		command.Env = []string{"PATH=" + strings.Join(append(dirs, filepath.Join(root, "none"), "/usr/bin", "/bin"), ":")}
		out, err := command.Output()
		if err != nil {
			t.Fatal(err)
		}
		return there{home: home, found: foundVibests(strings.Split(strings.TrimSpace(string(out)), "\n")), platform: &update.PlatformTarget{ID: "darwin-arm64"}}
	}
	refused := func(t there) string {
		if err := t.refusal("b-host"); err != nil {
			return err.Error()
		}
		return ""
	}

	one := at(filepath.Dir(installed), filepath.Dir(alias))
	if len(one.found) != 1 || one.found[0] != (update.PathVibest{Link: installed, Real: version}) || refused(one) != "" {
		t.Fatalf("install.sh's vibest behind two links: %+v %s", one.found, refused(one))
	}
	if _, packaged := one.packaged(); packaged {
		t.Fatal("install.sh's vibest read as a package-manager install")
	}
	if none := at(); len(none.found) != 0 || refused(none) != "" {
		t.Fatalf("no vibest: %+v %s", none.found, refused(none))
	}

	owned, packaged := at(filepath.Dir(bunLink)).packaged()
	shown := update.InstallCommandElsewhere(owned.Real, "2.0.0", &update.PlatformTarget{ID: "darwin-arm64"}).Shown()
	if want := "BUN_INSTALL=" + filepath.Join(home, ".bun") + " bun add -g @vibest/cli@2.0.0 @vibest/cli-darwin-arm64@2.0.0"; !packaged || shown != want || refused(at(filepath.Dir(bunLink))) != "" {
		t.Fatalf("bun's vibest: %v %+v\n got %s\nwant %s", packaged, owned, shown, want)
	}

	two := refused(at(filepath.Dir(installed), filepath.Dir(bunLink)))
	for _, part := range []string{"b-host has 2 vibest installs on PATH", "rm " + installed, "bun remove -g @vibest/cli", "Nothing was changed there"} {
		if !strings.Contains(two, part) {
			t.Fatalf("two installs: %q lacks %q", two, part)
		}
	}
	if shim := refused(at(filepath.Dir(installed), filepath.Dir(copied))); !strings.Contains(shim, copied+" (not a link: a wrapper script or a copy another tool manages") || strings.Contains(shim, "rm "+copied) {
		t.Fatalf("a second vibest that is no link: %q", shim)
	}
	if other := refused(at(filepath.Dir(copied))); !strings.Contains(other, copied) || !strings.Contains(other, "would leave a second vibest beside it") {
		t.Fatalf("a vibest neither install.sh nor a package manager put there: %q", other)
	}
}
