package cli

import (
	"encoding/json"
	"fmt"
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

func (d schemaDocument) printedAs(name, stdout string) error {
	schema, ok := d.outputs[name]
	op := operationNamed(name)
	switch {
	case op != nil && op.Returns == "":
		if stdout != "" {
			return fmt.Errorf("%s answers no body, and the command printed %q", name, stdout)
		}
		return nil
	case !ok:
		return fmt.Errorf("%s has no JSON Schema in openapi.json or testdata/output_schemas.json", name)
	}
	lines := []string{stdout}
	if op != nil && op.Stream {
		lines = strings.Split(stdout, "\n")
	}
	for _, line := range lines {
		var value any
		if err := json.Unmarshal([]byte(line), &value); err != nil {
			return fmt.Errorf("%s: not JSON: %v", name, err)
		}
		if err := d.validate(schema, value, name); err != nil {
			return err
		}
	}
	return nil
}

func TestEveryLeafPrintsTheTypeItStates(t *testing.T) {
	schemas := loadOutputSchemas(t)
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
		if c.Agent && shortenedRows[leaf.Returns[0]] != "" {
			continue
		}
		printed[path] = true
		stdout = strings.TrimRight(stdout, "\n")
		if leaf.Prints != "" && !json.Valid([]byte(stdout)) {
			continue
		}
		var reasons []string
		for _, name := range leaf.Returns {
			err := schemas.printedAs(name, stdout)
			if err == nil {
				reasons = nil
				break
			}
			reasons = append(reasons, err.Error())
		}
		if len(reasons) > 0 {
			t.Errorf("vibest %s printed what its help does not state:\n%s\n%s", strings.Join(c.Argv, " "), stdout, strings.Join(reasons, "\n"))
		}
	}
	leaves(rootCommand(), nil, func(cmd *Command, path string) {
		if len(cmd.Returns) > 0 && !strings.HasPrefix(path, "vibest api ") && !printed[path] {
			t.Errorf("%s has no case in %s that prints its answer", path, parityFixture)
		}
	})
}

func TestOnlyAnAgentSessionAsksForAFile(t *testing.T) {
	version := binaryVersion(t)
	asked := map[string]bool{}
	for _, c := range readParityCases(t) {
		if c.Code == nil || *c.Code != 0 || asksHelp(c.Argv) {
			continue
		}
		leaf, path := leafOf(c.Argv)
		if leaf == nil || !spills(leaf) {
			continue
		}
		if got := runParity(t, version, c); !c.Agent && len(got.preferred) > 0 {
			t.Errorf("vibest %s run by a person asked for a file: %v", strings.Join(c.Argv, " "), got.preferred)
		}
		agent := *c
		agent.Agent = true
		got := runParity(t, version, &agent)
		if strings.HasPrefix(got.stderr, "Forbidden: ") {
			asked[path] = true
		}
		if got.code != 0 || len(got.requests) == countPings(got.requests) {
			continue
		}
		asked[path] = true
		if stated := statedRequests(leaf, got.requests); len(stated) == 0 || !askedOn(stated, got.preferred) {
			t.Errorf("vibest %s run by an agent session did not ask for a file on %v: %v", strings.Join(c.Argv, " "), stated, got.preferred)
		}
		full := agent
		full.Argv = withFull(c.Argv)
		if got := runParity(t, version, &full); len(got.preferred) > 0 {
			t.Errorf("vibest %s --full asked for a file: %v", strings.Join(c.Argv, " "), got.preferred)
		}
	}
	leaves(rootCommand(), nil, func(cmd *Command, path string) {
		if spills(cmd) && !strings.HasPrefix(path, "vibest api ") && !asked[path] {
			t.Errorf("%s may print a large answer, and no case in %s runs it in an agent session", path, parityFixture)
		}
	})
}

func countPings(requests []any) int {
	pings := 0
	for _, request := range requests {
		if fields, ok := request.([]any); ok && len(fields) > 1 && fields[1] == "/api/server/ping" {
			pings++
		}
	}
	return pings
}

func statedRequests(leaf *Command, requests []any) []string {
	var stated []string
	for _, request := range requests {
		fields := request.([]any)
		method, target := fields[0].(string), fields[1].(string)
		path, _, _ := strings.Cut(target, "?")
		endpoint, ok := endpointOf(method, path)
		if !ok {
			continue
		}
		for _, name := range leaf.Returns {
			if name == endpoint.ID {
				stated = append(stated, method+" "+target)
			}
		}
	}
	return stated
}

func askedOn(stated, preferred []string) bool {
	for _, request := range stated {
		found := false
		for _, asked := range preferred {
			found = found || strings.HasPrefix(asked, request+" ")
		}
		if !found {
			return false
		}
	}
	return true
}

func withFull(argv []string) []string {
	for i, word := range argv {
		if word == "--" {
			return append(append(append([]string{}, argv[:i]...), "--full"), argv[i:]...)
		}
	}
	return append(append([]string{}, argv...), "--full")
}
