package harnessdetect

import (
	"slices"
	"strings"
)

func Without(env []string) []string {
	var kept []string
	for _, entry := range env {
		if name, _, _ := strings.Cut(entry, "="); !named(name) {
			kept = append(kept, entry)
		}
	}
	return kept
}

func named(name string) bool {
	for _, d := range slices.Concat(harnesses, hosts) {
		if slices.Contains(d.sessionEnv, name) || slices.ContainsFunc(d.env, func(s signal) bool { return s.name == name }) {
			return true
		}
	}
	return false
}
