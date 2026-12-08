package update

import (
	"errors"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
)

func Processes() (string, error) {
	out, err := exec.Command("ps", "axeww", "-o", "command=").Output()
	if err != nil {
		return "", err
	}
	if len(strings.TrimSpace(string(out))) == 0 {
		return "", errors.New("ps listed no process")
	}
	return string(out), nil
}

func PruneVersions(versionsDir string, keep []string, processes string) []string {
	entries, err := os.ReadDir(versionsDir)
	if err != nil {
		return nil
	}
	var removed []string
	for _, entry := range entries {
		name := entry.Name()
		dir := joinPath(versionsDir, name)
		if strings.HasPrefix(name, ".") {
			if !strings.HasPrefix(name, ".download.") || !downloadAbandoned(name) {
				continue
			}
		} else if contains(keep, name) || strings.Contains(processes, dir+"/") {
			continue
		}
		if os.RemoveAll(dir) == nil {
			removed = append(removed, name)
		}
	}
	return removed
}

func downloadAbandoned(name string) bool {
	pidText, _, found := strings.Cut(strings.TrimPrefix(name, ".download."), "-")
	pid, err := strconv.Atoi(pidText)
	if !found || err != nil || pid <= 0 {
		return false
	}
	return errors.Is(syscall.Kill(pid, 0), syscall.ESRCH)
}

func contains(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}
