package cli

import (
	"strings"
	"testing"
)

func TestEveryRootCommandHasAGroup(t *testing.T) {
	root := visibleCommand()
	for _, group := range commandGroups {
		for _, name := range group.commands {
			if root.subcommand(name) == nil {
				t.Errorf("group %s names %q, which is not a root command", group.title, name)
			}
		}
	}
	for _, sub := range root.Subcommands {
		if !sub.Hide && sub.Group == "" {
			t.Errorf("vibest %s is in no group of commandGroups in root.go", sub.Name)
		}
	}
}

func TestRootHelpIsGroupedWithoutHelpCommand(t *testing.T) {
	env := newFactsEnv(t)
	page := env.run(t, "--help").Stdout
	last := -1
	for _, group := range commandGroups {
		at := strings.Index(page, "\n"+group.title+"\n")
		if at <= last {
			t.Fatalf("group %q missing or out of order in:\n%s", group.title, page)
		}
		last = at
	}
	if strings.Contains(page, "Available Commands:") || strings.Contains(page, "\n  help ") {
		t.Fatalf("ungrouped or help command listed in:\n%s", page)
	}
	if got := env.run(t, "help", "web"); got.Code != 0 || !strings.Contains(got.Stdout, "one-time link") {
		t.Fatalf("vibest help web: exit %d\n%s%s", got.Code, got.Stdout, got.Stderr)
	}
}
