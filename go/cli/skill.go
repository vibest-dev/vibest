package cli

import (
	"strings"
	"unicode"

	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/skills"
)

func skillCommand() *Command {
	return &Command{
		Name:      "skill",
		About:     "Built-in skills: list and read them",
		LongAbout: "The skills built into this vibest, the same version as the CLI: how agents use vibest. Works without vibestd and outside a repository",
		Subcommands: []*Command{
			{
				Name:    "ls",
				About:   "Each built-in skill with its description",
				Run:     skillLs,
				Returns: []string{"SkillList"},
			},
			{
				Name:  "get",
				About: "Print a skill's SKILL.md as Markdown, or a file beside it",
				Args: []*Arg{
					{ID: "name", Help: "A built-in skill, as vibest skill ls names it", ValueName: "name", Required: true},
					{ID: "file", Help: "A file the skill names, printed as it is", ValueName: "file"},
				},
				Run:    skillGet,
				Prints: "plain text: the skill's Markdown, or the file",
			},
		},
	}
}

func skillLs(m *Matches) int {
	listed := make([]any, len(skills.Builtin))
	for i, skill := range skills.Builtin {
		listed[i] = sock.NewObject().Set("name", skill.Name).Set("description", skill.Description)
	}
	writeJSONLine(listPage(listed))
	return 0
}

func skillGet(m *Matches) int {
	name, _ := m.Value("name")
	skill, ok := findSkill(name)
	if !ok {
		return exitText(unknownSkillError(name))
	}
	if file, named := m.Value("file"); named {
		body, ok := skill.File(file)
		if !ok {
			return exitText("UnknownSkillFile: the skill " + skill.Name + " has no file " + sock.JSON(file))
		}
		WriteStdout(body)
		return 0
	}
	WriteStdoutLine(strings.TrimRightFunc(skill.Body, unicode.IsSpace))
	return 0
}

func isPlainName(name string) bool {
	if name == "" || !isASCIIAlnum(name[0]) {
		return false
	}
	for i := 1; i < len(name); i++ {
		if !isASCIIAlnum(name[i]) && name[i] != '_' && name[i] != '-' {
			return false
		}
	}
	return true
}

func findSkill(name string) (skills.Skill, bool) {
	if isPlainName(name) {
		for _, skill := range skills.Builtin {
			if skill.Name == name {
				return skill, true
			}
		}
	}
	return skills.Skill{}, false
}

func unknownSkillError(name string) string {
	known := make([]string, len(skills.Builtin))
	for i, skill := range skills.Builtin {
		known[i] = skill.Name
	}
	return "UnknownSkill: no built-in skill " + sock.JSON(name) + "; the skills are " + strings.Join(known, ", ")
}
