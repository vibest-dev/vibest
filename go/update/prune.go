package update

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

func Processes() (string, error) {
	nonce := make([]byte, 16)
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	marker := "vibest-ps-" + hex.EncodeToString(nonce)
	ps := exec.Command("ps", "axeww", "-o", "pid=", "-o", "command=")
	ps.Env = append(os.Environ(), "VIBEST_PS_MARKER="+marker)
	out, err := ps.Output()
	if err != nil {
		return "", err
	}
	if !strings.Contains(string(out), marker) {
		return "", errors.New("ps does not show the environment of processes")
	}
	return string(out), nil
}

func PruneVersions(versionsDir string, keep []string, processes string) []string {
	entries, err := os.ReadDir(versionsDir)
	if err != nil {
		return nil
	}
	resolved, err := filepath.EvalSymlinks(versionsDir)
	if err != nil {
		return nil
	}
	pids := map[string]bool{}
	for _, line := range strings.Split(processes, "\n") {
		if fields := strings.Fields(line); len(fields) > 0 {
			pids[fields[0]] = true
		}
	}
	var removed []string
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasPrefix(name, ".") {
			if !strings.HasPrefix(name, ".download.") || !downloadAbandoned(name, pids) {
				continue
			}
		} else if contains(keep, name) || strings.Contains(processes, joinPath(versionsDir, name)+"/") || strings.Contains(processes, joinPath(resolved, name)+"/") {
			continue
		}
		if os.RemoveAll(joinPath(versionsDir, name)) == nil {
			removed = append(removed, name)
		}
	}
	return removed
}

func downloadAbandoned(name string, running map[string]bool) bool {
	pid, _, found := strings.Cut(strings.TrimPrefix(name, ".download."), "-")
	if n, err := strconv.Atoi(pid); !found || err != nil || n <= 0 {
		return false
	}
	return !running[pid]
}

func contains(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}
