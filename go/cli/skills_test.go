package cli

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/skills"
)

func TestBuiltinSkillsAreTheSortedSkillDirectories(t *testing.T) {
	entries, err := os.ReadDir("../../skills")
	if err != nil {
		t.Fatal(err)
	}
	var want []string
	for _, entry := range entries {
		if _, err := os.Stat(filepath.Join("../../skills", entry.Name(), "SKILL.md")); entry.IsDir() && err == nil {
			want = append(want, entry.Name())
		}
	}
	var got []string
	for _, skill := range skills.Builtin {
		got = append(got, skill.Name)
		body, err := os.ReadFile(filepath.Join("../../skills", skill.Name, "SKILL.md"))
		if err != nil || string(body) != skill.Body {
			t.Errorf("%s: body differs from SKILL.md", skill.Name)
		}
		if skill.Description == "" || strings.Contains(skill.Description, "\n") {
			t.Errorf("%s: description %q", skill.Name, skill.Description)
		}
	}
	if !slices.Equal(got, want) || !slices.IsSorted(got) {
		t.Fatalf("want %q got %q", want, got)
	}
}
