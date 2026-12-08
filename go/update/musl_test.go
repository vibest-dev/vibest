package update

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMuslNeedsLibstdcxxAndLibgcc(t *testing.T) {
	lib, usrLib := t.TempDir(), t.TempDir()
	dirs := []string{lib, usrLib}
	musl, glibc := FindTarget("linux-x64-musl"), FindTarget("linux-x64")
	if !musl.LacksCxxRuntime(dirs) {
		t.Fatal("plain Alpine: no libstdc++ and no libgcc, yet nothing was missing")
	}
	if glibc.LacksCxxRuntime(dirs) || FindTarget("darwin-arm64").LacksCxxRuntime(dirs) {
		t.Fatal("only a musl target needs the C++ runtime checked")
	}
	if err := os.WriteFile(filepath.Join(usrLib, "libstdc++.so.6"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if !musl.LacksCxxRuntime(dirs) {
		t.Fatal("libgcc is still missing")
	}
	if err := os.WriteFile(filepath.Join(lib, "libgcc_s.so.1"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if musl.LacksCxxRuntime(dirs) {
		t.Fatal("both libraries are there")
	}
}
