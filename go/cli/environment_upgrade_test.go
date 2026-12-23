package cli

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/update"
)

func vibestsOn(t *testing.T, home string, dirs ...string) there {
	t.Helper()
	command := exec.Command("sh", "-c", pathVibests)
	command.Env = []string{"PATH=" + strings.Join(append(dirs, filepath.Join(home, "none"), "/usr/bin", "/bin"), ":")}
	out, err := command.Output()
	if err != nil {
		t.Fatal(err)
	}
	return there{home: home, found: foundVibests(strings.Split(strings.TrimSpace(string(out)), "\n")), platform: &update.PlatformTarget{ID: "darwin-arm64"}}
}

func refused(t there) string {
	if err := t.refusal("b-host"); err != nil {
		return err.Error()
	}
	return ""
}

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
		testkit.WriteExecutable(t, file, "#!/bin/sh\necho 'vibest v1.0.0'\n")
	}
	for link, to := range map[string]string{installed: version, bunLink: "../install/global/node_modules/@vibest/cli/bin/vibest", alias: installed} {
		testkit.Symlink(t, to, link)
	}
	at := func(dirs ...string) there {
		return vibestsOn(t, home, dirs...)
	}

	one := at(filepath.Dir(installed), filepath.Dir(alias))
	if len(one.found) != 1 || one.found[0] != (update.PathVibest{Link: installed, Real: version, LinkDir: filepath.Dir(installed), Version: "1.0.0"}) || refused(one) != "" {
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
	for _, part := range []string{"b-host has 2 vibest installs on PATH", installed + " 1.0.0, remove it with: rm " + installed + "\n", bunLink + " 1.0.0, remove it with: bun remove -g @vibest/cli\n", "Nothing was changed there"} {
		if !strings.Contains(two, part) {
			t.Fatalf("two installs: %q lacks %q", two, part)
		}
	}
	if shim := refused(at(filepath.Dir(installed), filepath.Dir(copied))); !strings.Contains(shim, copied+" 1.0.0, not a link: a wrapper script or a copy another tool manages") || strings.Contains(shim, "rm "+copied) {
		t.Fatalf("a second vibest that is no link: %q", shim)
	}
	if other := refused(at(filepath.Dir(copied))); !strings.Contains(other, copied) || !strings.Contains(other, "would leave a second vibest beside it") {
		t.Fatalf("a vibest neither install.sh nor a package manager put there: %q", other)
	}
}

func TestSeveralInstallsShowTheirVersionsAndACommandThatRemovesEach(t *testing.T) {
	root, err := filepath.EvalSymlinks(testkit.TempDir(t))
	if err != nil {
		t.Fatal(err)
	}
	home := filepath.Join(root, "home")
	own, ofRoot, byHand := filepath.Join(home, ".local"), filepath.Join(root, "opt/node"), filepath.Join(root, "usr/local/bin/vibest")
	for prefix, version := range map[string]string{own: "0.0.5", ofRoot: "0.0.2-beta.9"} {
		testkit.WriteExecutable(t, filepath.Join(prefix, "lib/node_modules/@vibest/cli/bin/vibest"), "#!/bin/sh\necho 'vibest v"+version+"'\n")
		testkit.Symlink(t, "../lib/node_modules/@vibest/cli/bin/vibest", filepath.Join(prefix, "bin/vibest"))
	}
	testkit.Symlink(t, filepath.Join(ofRoot, "bin/vibest"), byHand)
	testkit.ReadOnlyUntilTheEnd(t, filepath.Join(ofRoot, "lib/node_modules"), filepath.Dir(byHand))

	got := refused(vibestsOn(t, home, filepath.Join(own, "bin"), filepath.Dir(byHand), filepath.Join(own, "bin")))
	want := "EnvironmentUpgradeFailed: b-host has 2 vibest installs on PATH:\n" +
		"  " + own + "/bin/vibest 0.0.5, remove it with: npm uninstall -g --prefix " + own + " @vibest/cli\n" +
		"  " + byHand + " 0.0.2-beta.9, remove it with: sudo env PATH=" + ofRoot + `/bin:"$PATH" npm uninstall -g --prefix ` + ofRoot + " @vibest/cli && sudo rm " + byHand + "\n" +
		"Keep one and remove the rest there, then run this again. Nothing was changed there"
	if got != want {
		t.Fatalf("\n got %s\nwant %s", got, want)
	}
}

func TestSeveralInstallsAreNamedWhenTheFirstCannotSayItsVersion(t *testing.T) {
	root, err := filepath.EvalSymlinks(testkit.TempDir(t))
	if err != nil {
		t.Fatal(err)
	}
	home, bin := filepath.Join(root, "home"), filepath.Join(root, "bin")
	broken, working := filepath.Join(home, ".local/bin/vibest"), filepath.Join(bin, "vibest")
	testkit.WriteExecutable(t, broken, "#!/bin/sh\nexit 1\n")
	testkit.WriteExecutable(t, working, "#!/bin/sh\necho 'vibest v0.0.5'\n")
	testkit.WriteExecutable(t, filepath.Join(bin, "ssh"), "#!/bin/sh\nfor last in \"$@\"; do :; done\neval \"$last\"\n")
	t.Setenv("HOME", home)
	t.Setenv("SHELL", "/usr/bin/false")
	t.Setenv("PATH", bin+":/usr/bin:/bin")

	_, err = probe("b-host")
	if err == nil || !strings.Contains(err.Error(), "b-host has 2 vibest installs on PATH:\n  "+broken+" (version unreadable), ") || !strings.Contains(err.Error(), "\n  "+working+" 0.0.5, ") {
		t.Fatalf("two installs, the first broken: %v", err)
	}
}
