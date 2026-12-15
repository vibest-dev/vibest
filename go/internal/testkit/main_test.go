package testkit

import (
	"os"
	"testing"
)

func TestMain(m *testing.M) {
	os.Exit(RunWithIsolatedHome(m))
}
