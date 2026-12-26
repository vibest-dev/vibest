package cli

import (
	"strconv"
	"strings"

	"github.com/vibest-dev/vibest/go/sock"
)

const fullFlag = "full"

func operationNamed(id string) *Operation {
	for i := range Operations {
		if Operations[i].ID == id {
			return &Operations[i]
		}
	}
	return nil
}

func spillable(op *Operation) bool {
	return op != nil && !op.Stream && op.Returns != ""
}

func indented(text string) string {
	lines := strings.Split(text, "\n")
	for i, line := range lines {
		if line != "" {
			lines[i] = "  " + line
		}
	}
	return strings.Join(lines, "\n")
}

func returnedHelp(spec *Command, name string) string {
	if declared, ok := CLIOutputs[name]; ok {
		return "one line of JSON, as TypeScript:\n\n" + indented(declared)
	}
	op := operationNamed(name)
	text := ""
	switch {
	case op.Binary:
		text = "the bytes " + op.ID + " answers, written to stdout unchanged"
	case op.Returns == "":
		text = "nothing; exit status 0 means it was done (" + op.ID + " answers no body)"
	case op.Stream:
		text = "one JSON line per event, until interrupted; each event of " + op.ID + ", as TypeScript:\n\n" + indented(op.Returns)
	case spec.Repeat:
		text = "one line of JSON per argument, the answer of " + op.ID + ", as TypeScript:\n\n" + indented(op.Returns)
	default:
		text = "one line of JSON, the answer of " + op.ID + ", as TypeScript:\n\n" + indented(op.Returns)
	}
	if op.Paged && takesCursor(spec) {
		text += "\n\nThe list continues while cursor.next is present: pass it as --cursor for the next page"
	}
	if len(op.Errors) > 0 {
		text += "\n\nFails with one of these error tags: " + strings.Join(op.Errors, ", ")
	}
	return text
}

func outputHelp(spec *Command) string {
	if len(spec.Returns) == 0 {
		if spec.Prints == "" {
			return ""
		}
		return "Output: " + spec.Prints
	}
	parts := make([]string, len(spec.Returns))
	for i, name := range spec.Returns {
		parts[i] = returnedHelp(spec, name)
	}
	if spec.Prints != "" {
		parts = append(parts, spec.Prints)
	}
	return "Output: " + strings.Join(parts, "\n\nOr, depending on the arguments: ")
}

func spills(spec *Command) bool {
	for _, name := range spec.Returns {
		if spillable(operationNamed(name)) {
			return true
		}
	}
	return false
}

func addFullFlag(spec *Command) {
	if spills(spec) {
		spec.Args = append(spec.Args, &Arg{ID: fullFlag, Long: fullFlag, Action: SetTrue, Help: "In an agent session, print the whole answer on stdout even over " + strconv.Itoa(SpillBytes/1024) + " KiB instead of writing it to a file; a person always gets the whole answer"})
	}
}

func minimalAnswer(m *Matches) bool {
	_, agent := sock.AgentSessionFromEnv()
	return agent && m != nil && spills(m.Command) && !m.Flag(fullFlag)
}

func takesCursor(spec *Command) bool {
	for _, arg := range spec.options() {
		if arg.Long == "cursor" {
			return true
		}
	}
	return false
}
