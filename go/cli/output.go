package cli

import (
	"strconv"
	"strings"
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
	case op.Returns == "":
		return "nothing; exit status 0 means it was done (" + op.ID + " answers no body)"
	case op.Stream:
		text = "one JSON line per event, until interrupted; each event of " + op.ID + ", as TypeScript:\n\n" + indented(op.Returns)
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
	if spec.Prints != "" {
		return "Output: " + spec.Prints
	}
	if len(spec.Returns) == 0 {
		return ""
	}
	parts := make([]string, len(spec.Returns))
	for i, name := range spec.Returns {
		parts[i] = returnedHelp(spec, name)
	}
	text := "Output: " + strings.Join(parts, "\n\nOr, depending on the arguments: ")
	if spec.Spills {
		text += "\n\nAn answer over " + strconv.Itoa(SpillBytes/1024) + " KiB is written to a file instead, and this prints, in its place:\n\n" + indented(SpilledType) + "\n\n--" + fullFlag + " prints the whole answer however large"
	}
	return text
}

func addFullFlag(spec *Command) {
	if spec.Spills {
		spec.Args = append(spec.Args, &Arg{ID: fullFlag, Long: fullFlag, Action: SetTrue, Help: "Print the whole answer on stdout, even over " + strconv.Itoa(SpillBytes/1024) + " KiB"})
	}
}

func minimalAnswer(m *Matches) bool {
	return m.Command.Spills && !m.Flag(fullFlag)
}

func isSpilled(value any) bool {
	return member(value, "truncated") == true && isString(member(value, "outputFile"))
}

func takesCursor(spec *Command) bool {
	for _, arg := range spec.options() {
		if arg.Long == "cursor" {
			return true
		}
	}
	return false
}
