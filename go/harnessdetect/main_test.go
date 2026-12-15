package harnessdetect

import (
	"os"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
)

func TestMain(m *testing.M) {
	os.Exit(testkit.RunWithIsolatedHome(m))
}
