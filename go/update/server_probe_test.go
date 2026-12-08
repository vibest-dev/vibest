package update

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestServerStartFailureNamesTheLoaderError(t *testing.T) {
	dir := t.TempDir()
	write := func(name, script string) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
			t.Fatal(err)
		}
		return path
	}
	starts := write("starts", "#!/bin/sh\necho 'vibestd takes no arguments; start it with vibest server start' >&2\nexit 2\n")
	broken := write("broken", "#!/bin/sh\necho 'Error loading shared library libstdc++.so.6: No such file or directory (needed by vibestd)' >&2\necho 'Error relocating vibestd: _ZdlPv: symbol not found' >&2\nexit 127\n")
	musl, glibc := *FindTarget("linux-x64-musl"), *FindTarget("linux-x64")
	if got := ServerStartFailure(starts, musl, 5*time.Second); got != "" {
		t.Fatalf("a vibestd that starts was refused: %q", got)
	}
	if got := ServerStartFailure(broken, glibc, 5*time.Second); got != "vibestd cannot start on this system (Error loading shared library libstdc++.so.6: No such file or directory (needed by vibestd))" {
		t.Fatalf("glibc: %q", got)
	}
	if got := ServerStartFailure(broken, musl, 5*time.Second); got != "vibestd cannot start on this system (Error loading shared library libstdc++.so.6: No such file or directory (needed by vibestd)); on musl it needs libstdc++ and libgcc (on Alpine: apk add libstdc++ libgcc)" {
		t.Fatalf("musl: %q", got)
	}
	if got := ServerStartFailure(filepath.Join(dir, "missing"), glibc, 5*time.Second); got == "" {
		t.Fatal("a missing vibestd was taken as started")
	}
}
