package cli

import (
	"strings"
	"testing"
)

func leaves(cmd *Command, path []string, visit func(*Command, string)) {
	path = append(path, cmd.Name)
	if cmd.Run != nil {
		visit(cmd, strings.Join(path, " "))
	}
	for _, sub := range cmd.Subcommands {
		leaves(sub, path, visit)
	}
	if cmd.Name == "api" {
		for i := range Operations {
			visit(operationCommand(&Operations[i]), strings.Join(append(path, Operations[i].ID), " "))
		}
	}
}

func TestEveryLeafCommandStatesItsOutput(t *testing.T) {
	leaves(rootCommand(), nil, func(cmd *Command, path string) {
		switch {
		case len(cmd.Returns) > 0 && cmd.Prints != "":
			t.Errorf("%s states its output twice", path)
		case cmd.Prints != "":
		case len(cmd.Returns) == 0:
			t.Errorf("%s states no output: give it Returns (the operations or shapes it prints) or Prints", path)
		}
		for _, name := range cmd.Returns {
			if _, known := CLIOutputs[name]; !known && operationNamed(name) == nil {
				t.Errorf("%s returns %s, which is no operation and no CLI output", path, name)
			}
		}
	})
}
