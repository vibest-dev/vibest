package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
)

var vibestBin string

func TestMain(m *testing.M) {
	os.Exit(runTests(m))
}

func runTests(m *testing.M) int {
	restoreHome, err := testkit.IsolateHome()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer restoreHome()
	config := os.Getenv("XDG_CONFIG_HOME")
	if config == "" && os.Getenv("HOME") != "" {
		config = filepath.Join(os.Getenv("HOME"), ".config")
	}
	homes = Home{User: os.Getenv("HOME"), Vibest: os.Getenv("VIBEST_HOME"), Config: config}
	dir, err := os.MkdirTemp("", "vibest-cli-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer os.RemoveAll(dir)
	vibestBin = filepath.Join(dir, "vibest")
	if err := buildBinary(vibestBin); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return m.Run()
}

func useVibestHome(t *testing.T, dir string) {
	saved := homes
	homes.Vibest = dir
	t.Cleanup(func() { homes = saved })
}

func packageVersion() (string, error) {
	data, err := os.ReadFile("../../packages/cli/package.json")
	if err != nil {
		return "", err
	}
	var manifest struct {
		Version string `json:"version"`
	}
	err = json.Unmarshal(data, &manifest)
	return manifest.Version, err
}

func buildBinary(out string) error {
	version, err := packageVersion()
	if err != nil {
		return err
	}
	build := exec.Command("go", "build", "-buildvcs=false", "-ldflags", "-X github.com/vibest-dev/vibest/go/cli.Version="+version, "-o", out, "../cmd/vibest")
	if output, err := build.CombinedOutput(); err != nil {
		return fmt.Errorf("go build: %v\n%s", err, output)
	}
	return nil
}

type outcome struct {
	Code   int    `json:"code"`
	Stdout string `json:"stdout"`
	Stderr string `json:"stderr"`
}

type invocation struct {
	bin   string
	args  []string
	env   []string
	dir   string
	stdin []byte
}

func (call invocation) run(t testing.TB) outcome {
	t.Helper()
	cmd := exec.Command(call.bin, call.args...)
	cmd.Env = call.env
	cmd.Dir = call.dir
	if call.stdin != nil {
		cmd.Stdin = bytes.NewReader(call.stdin)
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	var exit *exec.ExitError
	if err != nil && !errors.As(err, &exit) {
		t.Errorf("run %s %q: %v", call.bin, call.args, err)
		return outcome{Code: -1}
	}
	return outcome{Code: cmd.ProcessState.ExitCode(), Stdout: stdout.String(), Stderr: stderr.String()}
}

func isolatedEnv(t testing.TB, extra ...string) []string {
	t.Helper()
	home := t.TempDir()
	return append([]string{"PATH=/usr/bin:/bin", "HOME=" + home, "VIBEST_HOME=" + filepath.Join(home, "vibest")}, extra...)
}
