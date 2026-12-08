package update

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"syscall"
)

func PruneVersions(versionsDir string, keep []string, running string) []string {
	entries, err := os.ReadDir(versionsDir)
	if err != nil {
		return nil
	}
	var removed []string
	for _, entry := range entries {
		name := entry.Name()
		dir := joinPath(versionsDir, name)
		switch {
		case strings.HasPrefix(name, ".download."):
			if downloadAlive(name) {
				continue
			}
		case strings.HasPrefix(name, "."), contains(keep, name), strings.Contains(running, dir+"/"):
			continue
		}
		if os.RemoveAll(dir) == nil {
			removed = append(removed, name)
		}
	}
	return removed
}

func downloadAlive(name string) bool {
	pidText, _, _ := strings.Cut(strings.TrimPrefix(name, ".download."), "-")
	pid, err := strconv.Atoi(pidText)
	if err != nil || pid <= 0 {
		return false
	}
	err = syscall.Kill(pid, 0)
	return err == nil || errors.Is(err, syscall.EPERM)
}

func contains(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}
