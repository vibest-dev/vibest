package update

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
)

func TestPruneKeepsNewPreviousRunningAndLiveDownloads(t *testing.T) {
	dir := t.TempDir()
	live := ".download." + strconv.Itoa(os.Getpid()) + "-1"
	for _, name := range []string{"0.9.0", "1.0.0", "1.1.0", "1.2.0", live, ".download.999999999-1", ".download.Ab3xYz"} {
		if err := os.MkdirAll(filepath.Join(dir, name, "bin"), 0o777); err != nil {
			t.Fatal(err)
		}
	}
	running := "/bin/zsh\n" + filepath.Join(dir, "0.9.0", "bin", "vibest") + " server run\n"
	removed := PruneVersions(dir, []string{"1.2.0", "1.1.0"}, running)
	slices.Sort(removed)
	if want := []string{".download.999999999-1", ".download.Ab3xYz", "1.0.0"}; !slices.Equal(removed, want) {
		t.Fatalf("removed %v, want %v", removed, want)
	}
	left, _ := os.ReadDir(dir)
	var names []string
	for _, entry := range left {
		names = append(names, entry.Name())
	}
	if want := []string{live, "0.9.0", "1.1.0", "1.2.0"}; !slices.Equal(names, want) {
		t.Fatalf("left %v, want %v", names, want)
	}
}
