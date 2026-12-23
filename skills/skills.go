package skills

import (
	"embed"
	"io/fs"
	"sort"
	"strings"
)

//go:embed */SKILL.md */*.js
var files embed.FS

type Skill struct {
	Name        string
	Description string
	Body        string
}

var Builtin = load()

func (s Skill) File(name string) (string, bool) {
	body, err := files.ReadFile(s.Name + "/" + name)
	return string(body), err == nil
}

func load() []Skill {
	matches, _ := fs.Glob(files, "*/SKILL.md")
	sort.Strings(matches)
	var out []Skill
	for _, path := range matches {
		body, _ := files.ReadFile(path)
		out = append(out, Skill{
			Name:        strings.TrimSuffix(path, "/SKILL.md"),
			Description: frontmatterField(string(body), "description"),
			Body:        string(body),
		})
	}
	return out
}

func frontmatterField(markdown, field string) string {
	afterOpen, ok := strings.CutPrefix(markdown, "---\n")
	if !ok {
		return ""
	}
	frontmatter, _, ok := strings.Cut(afterOpen, "\n---")
	if !ok {
		return ""
	}
	prefix := field + ":"
	for _, line := range strings.Split(frontmatter, "\n") {
		if rest, ok := strings.CutPrefix(line, prefix); ok {
			return strings.TrimSpace(rest)
		}
	}
	return ""
}
