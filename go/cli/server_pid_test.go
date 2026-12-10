package cli

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/api"
)

func TestUnansweringServerOnlyWhenPingIsNotServed(t *testing.T) {
	if os.Getenv("VIBEST_TEST_SLEEP") != "" {
		time.Sleep(30 * time.Second)
		return
	}
	home := t.TempDir()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	vibestd := filepath.Join(home, "vibestd")
	if err := os.Symlink(self, vibestd); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(vibestd, "-test.run=^TestUnansweringServerOnlyWhenPingIsNotServed$")
	cmd.Env = append(os.Environ(), "VIBEST_TEST_SLEEP=1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	record := `{"pid":` + strconv.Itoa(cmd.Process.Pid) + `,"version":"0.0.2-beta.15"}`
	if err := os.WriteFile(filepath.Join(home, "vibestd.json"), []byte(record), 0o644); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		err  error
		want bool
	}{
		{"not served", &api.ApiError{Kind: api.ErrStatus, Status: 404}, true},
		{"timeout", &api.ApiError{Kind: api.ErrTimeout, TimedOut: true}, false},
		{"refused", &api.ApiError{Kind: api.ErrServerUnavailable, Connect: true}, false},
		{"server error", &api.ApiError{Kind: api.ErrStatus, Status: 500}, false},
	}
	for _, c := range cases {
		older, recorded := unansweringServer(home, c.err)
		if recorded != c.want {
			t.Fatalf("%s: recorded %v, want %v", c.name, recorded, c.want)
		}
		if recorded && (older.Version != "0.0.2-beta.15" || older.Pid == nil || int(*older.Pid) != cmd.Process.Pid) {
			t.Fatalf("%s: %+v", c.name, older)
		}
	}
}
