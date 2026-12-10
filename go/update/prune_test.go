package update

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"
)

func TestPruneHelperHoldsAVersionThroughItsEnvironment(t *testing.T) {
	if os.Getenv("VIBEST_PRUNE_HELPER") == "" {
		t.Skip("started by TestPruneKeepsWhatAnAgentStillRuns")
	}
	time.Sleep(time.Minute)
}

func TestPruneKeepsWhatAnAgentStillRuns(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "real", "versions"), 0o777); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, "real"), filepath.Join(root, "linked")); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "linked", "versions")
	canonical, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	live := ".download." + strconv.Itoa(os.Getpid()) + "-1"
	names := []string{"0.8.0", "0.9.0", "1.0.0", "1.1.0", "1.2.0", live, ".download.999999999-1", ".download.Ab3xYz"}
	for _, name := range names {
		if err := os.MkdirAll(filepath.Join(dir, name, "bin"), 0o777); err != nil {
			t.Fatal(err)
		}
	}
	agent := exec.Command(os.Args[0], "-test.run=^TestPruneHelperHoldsAVersionThroughItsEnvironment$")
	agentBin := filepath.Join(canonical, "0.9.0", "bin")
	agent.Env = append(os.Environ(), "VIBEST_PRUNE_HELPER=1", "VIBEST_CLI_PATH="+filepath.Join(agentBin, "vibest"), "PATH="+agentBin+":"+os.Getenv("PATH"))
	if err := agent.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = agent.Process.Kill(); _ = agent.Wait() })
	time.Sleep(200 * time.Millisecond)

	processes, err := Processes()
	if err != nil {
		t.Fatal(err)
	}
	removed := PruneVersions(dir, []string{"1.2.0", "1.1.0", "1.0.0"}, processes)
	slices.Sort(removed)
	if want := []string{".download.999999999-1", "0.8.0"}; !slices.Equal(removed, want) {
		t.Fatalf("removed %v, want %v", removed, want)
	}
	left, _ := os.ReadDir(dir)
	var kept []string
	for _, entry := range left {
		kept = append(kept, entry.Name())
	}
	want := []string{".download.Ab3xYz", live, "0.9.0", "1.0.0", "1.1.0", "1.2.0"}
	slices.Sort(want)
	if !slices.Equal(kept, want) {
		t.Fatalf("kept %v, want %v", kept, want)
	}
}

func TestProcessesFailsWithoutAPsThatShowsTheEnvironment(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	if _, err := Processes(); err == nil {
		t.Fatal("no ps, and yet processes were read: nothing may be pruned then")
	}
	busybox := t.TempDir()
	if err := os.WriteFile(filepath.Join(busybox, "ps"), []byte("#!/bin/sh\necho '    1 /sbin/init'\necho \"  $ ps $*\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", busybox)
	if _, err := Processes(); err == nil {
		t.Fatal("a ps that lists arguments only was trusted: versions an agent holds through its environment would be removed")
	}
}
