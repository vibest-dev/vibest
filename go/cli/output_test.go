package cli

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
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
		case len(cmd.Returns) == 0 && cmd.Prints == "":
			t.Errorf("%s states no output: give it Returns (the operations or shapes it prints) or Prints", path)
		}
		for _, name := range cmd.Returns {
			if _, known := CLIOutputs[name]; !known && operationNamed(name) == nil {
				t.Errorf("%s returns %s, which is no operation and no CLI output", path, name)
			}
		}
	})
}

func leafOf(argv []string) (*Command, string) {
	cmd := rootCommand()
	path := []string{cmd.Name}
	for i, word := range argv {
		if cmd.Name == "api" {
			if op := operationNamed(word); op != nil {
				return operationCommand(op), strings.Join(append(path, word), " ")
			}
		}
		sub := cmd.subcommand(word)
		if sub == nil {
			if strings.HasPrefix(word, "-") || i > 0 {
				break
			}
			return nil, ""
		}
		cmd = sub
		path = append(path, word)
	}
	if cmd.Run == nil {
		return nil, ""
	}
	return cmd, strings.Join(path, " ")
}

func printedAs(name, stdout string) bool {
	if _, own := CLIOutputs[name]; own {
		return json.Valid([]byte(stdout))
	}
	op := operationNamed(name)
	switch {
	case op.Returns == "":
		return stdout == ""
	case op.Stream:
		for _, line := range strings.Split(stdout, "\n") {
			if !json.Valid([]byte(line)) {
				return false
			}
		}
		return true
	}
	known, err := api.DecodeAnswer(op.ID, []byte(stdout))
	return known && err == nil
}

func TestEveryLeafPrintsTheTypeItStates(t *testing.T) {
	printed := map[string]bool{}
	for _, c := range readParityCases(t) {
		var stdout string
		if c.Code == nil || *c.Code != 0 || asksHelp(c.Argv) || json.Unmarshal(c.Stdout, &stdout) != nil {
			continue
		}
		leaf, path := leafOf(c.Argv)
		if leaf == nil || len(leaf.Returns) == 0 {
			continue
		}
		printed[path] = true
		stdout = strings.TrimRight(stdout, "\n")
		matched := leaf.Prints != "" && !json.Valid([]byte(stdout))
		for _, name := range leaf.Returns {
			matched = matched || printedAs(name, stdout)
		}
		if !matched {
			t.Errorf("vibest %s printed what none of %v states:\n%s", strings.Join(c.Argv, " "), leaf.Returns, stdout)
		}
	}
	leaves(rootCommand(), nil, func(cmd *Command, path string) {
		if len(cmd.Returns) > 0 && !strings.HasPrefix(path, "vibest api ") && !printed[path] {
			t.Errorf("%s has no case in %s that prints its answer", path, parityFixture)
		}
	})
}
