package update

import "testing"

func TestResolvesAllSixUnixTargets(t *testing.T) {
	cases := []struct {
		os, arch      string
		rosetta, musl bool
		want          string
	}{
		{"macos", "aarch64", false, false, "darwin-arm64"},
		{"darwin", "x86_64", false, false, "darwin-x64"},
		{"macos", "x86_64", true, false, "darwin-arm64"},
		{"linux", "aarch64", false, false, "linux-arm64"},
		{"linux", "aarch64", false, true, "linux-arm64-musl"},
		{"linux", "x86_64", false, false, "linux-x64"},
		{"linux", "x86_64", false, true, "linux-x64-musl"},
	}
	for _, c := range cases {
		target, err := ResolvePlatformTarget(c.os, c.arch, c.rosetta, c.musl)
		if err != nil || target.ID != c.want {
			t.Errorf("ResolvePlatformTarget(%q, %q, %v, %v) = %v, %v; want %s", c.os, c.arch, c.rosetta, c.musl, target, err, c.want)
		}
	}
}

func TestRejectsUnsupportedOSAndArch(t *testing.T) {
	if _, err := ResolvePlatformTarget("windows", "x86_64", false, false); err == nil || err.Error() != "no vibest build for windows x86_64" {
		t.Fatalf("windows: %v", err)
	}
	if _, err := ResolvePlatformTarget("linux", "riscv64", false, false); err == nil || err.Error() != "no vibest build for linux riscv64" {
		t.Fatalf("riscv64: %v", err)
	}
}

func TestTargetLookupAndArchiveNamingMatchMatrix(t *testing.T) {
	for _, target := range PlatformTargets {
		if found := FindTarget(target.ID); found == nil || *found != target {
			t.Errorf("FindTarget(%q) = %v", target.ID, found)
		}
		if target.ArchiveName() != "vibest-"+target.ID+".tar.gz" {
			t.Errorf("ArchiveName = %q", target.ArchiveName())
		}
	}
	if FindTarget("windows-x64") != nil {
		t.Fatal("windows-x64 must not resolve")
	}
}

func TestDetectsCurrentHostTarget(t *testing.T) {
	detected, err := DetectPlatformTarget()
	if err != nil || FindTarget(detected.ID) == nil {
		t.Fatalf("DetectPlatformTarget = %v, %v", detected, err)
	}
}
