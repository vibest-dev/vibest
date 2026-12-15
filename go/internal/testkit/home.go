package testkit

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

var isolatedHomeDirs = []struct{ name, dir string }{
	{"HOME", "home"},
	{"XDG_CONFIG_HOME", "config"},
	{"XDG_STATE_HOME", "state"},
	{"XDG_RUNTIME_DIR", "run"},
	{"VIBEST_HOME", "vibest"},
	{"HERDR_APP_HOME", "config/herdr-app"},
}

func RunWithIsolatedHome(m *testing.M) int {
	restore, err := IsolateHome()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer restore()
	return m.Run()
}

func IsolateHome() (func(), error) {
	root, err := os.MkdirTemp("/tmp", "vbh-")
	if err != nil {
		return nil, err
	}
	removeRoot := func() { _ = os.RemoveAll(root) }
	keepGoCaches()
	for _, entry := range isolatedHomeDirs {
		path := filepath.Join(root, entry.dir)
		if entry.name != "HERDR_APP_HOME" {
			if err := os.MkdirAll(path, 0o700); err != nil {
				removeRoot()
				return nil, err
			}
		}
		if err := os.Setenv(entry.name, path); err != nil {
			removeRoot()
			return nil, err
		}
	}
	return removeRoot, nil
}

func keepGoCaches() {
	out, err := exec.Command("go", "env", "-json", "GOCACHE", "GOMODCACHE", "GOPATH").Output()
	if err != nil {
		return
	}
	var resolved map[string]string
	if json.Unmarshal(out, &resolved) != nil {
		return
	}
	for name, value := range resolved {
		if os.Getenv(name) == "" && value != "" {
			os.Setenv(name, value)
		}
	}
}
