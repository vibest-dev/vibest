package cli

import (
	"os"
	"os/user"
	"testing"
)

func TestGoTestsNeverSeeTheRealHome(t *testing.T) {
	real, err := user.Current()
	if err != nil {
		t.Fatal(err)
	}
	if home, _ := os.UserHomeDir(); home == real.HomeDir {
		t.Fatalf("HOME is the real home %s: TestMain must isolate it", real.HomeDir)
	}
}
