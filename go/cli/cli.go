package cli

import (
	"fmt"
	"os"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/hook"
)

func connectCommand() *Command {
	return &Command{
		Name:  "connect",
		About: "What another machine's vibestd runs over ssh. Joins stdin and stdout to this machine's vibestd, and starts it when it is not running. Not for direct use",
		Hide:  true,
		Run:   connectRun,
	}
}

func connectRun(m *Matches) int {
	return runConnect()
}

func Main(args []string) int {
	for _, arg := range args {
		if !utf8.ValidString(arg) {
			WriteStderrLine("vibest: arguments must be valid UTF-8")
			return 2
		}
	}
	switch {
	case len(args) == 2 && args[0] == "daemon" && args[1] == "--foreground":
		return execVibestd()
	case len(args) == 1 && args[0] == "connect":
		return runConnect()
	case len(args) >= 2 && args[0] == "harness" && args[1] == "hook" && !builtinFlag(args[2:]):
		return runHarnessHook(args[2:])
	}
	return Run(args)
}

func execVibestd() int {
	return notPortedText("daemon --foreground")
}

func runConnect() int {
	return notPortedText("connect")
}

func runHarnessHook(tail []string) int {
	return hook.Run(tail, os.Stdin, os.Stdout, os.Stderr)
}

func notPorted(m *Matches) int {
	return notPortedText(strings.Join(m.Path, " "))
}

func notPortedText(command string) int {
	if command == "" {
		command = "vibest"
	} else {
		command = "vibest " + command
	}
	WriteStderrLine(command + ": not ported to Go yet")
	return 1
}

func WriteStdout(text string) {
	_, _ = os.Stdout.WriteString(text)
}

func WriteStderr(text string) {
	_, _ = os.Stderr.WriteString(text)
}

func WriteStdoutLine(text string) {
	WriteStdout(text + "\n")
}

func WriteStderrLine(text string) {
	WriteStderr(text + "\n")
}

func namedCommand(root *Command, path []string) *Command {
	current := root
	for _, name := range path {
		sub := current.subcommand(name)
		if sub == nil {
			break
		}
		current = sub
	}
	return current
}

func printable(text string) string {
	var out strings.Builder
	for _, ch := range text {
		if ch != '\n' && ch != '\t' && unicode.IsControl(ch) {
			fmt.Fprintf(&out, "\\x%02x", ch)
			continue
		}
		out.WriteRune(ch)
	}
	return out.String()
}

func fail(named *Command, err *cliError) int {
	text := err.text
	if !strings.Contains(text, "\nUsage: ") {
		text = strings.TrimRightFunc(text, unicode.IsSpace) + "\n" + helpUsage(named) + "\n"
	}
	WriteStderr(printable(text))
	return 2
}

func builtinOutcome(result *shaped) (help, version bool, invalid string) {
	for slot, values := range result.builtins {
		for _, value := range values {
			if value.negated {
				return false, false, "--no-" + builtinNames[slot].long + " takes no value, got '" + value.value + "'"
			}
		}
	}
	for slot, values := range result.builtins {
		if len(values) == 0 {
			continue
		}
		name := builtinNames[slot].long
		if len(values) > 1 {
			return false, false, "the argument '--" + name + "' cannot be used multiple times"
		}
		if _, ok := boolWord(values[0].value); !ok {
			return false, false, "invalid value '" + values[0].value + "' for '--" + name + "': expected true or false"
		}
		return slot == 0, slot == 1, ""
	}
	return false, false, ""
}

func Run(args []string) int {
	root := rootCommand()
	result := shape(root, args)
	named := namedCommand(root, result.path)
	help, version, invalid := builtinOutcome(result)
	switch {
	case help:
		WriteStdout(renderHelp(named, style{color: stdoutColor()}, true))
		return 0
	case version:
		WriteStdout(renderVersion(root))
		return 0
	case invalid != "":
		return fail(named, shapeFailure(named, invalid))
	}
	if len(result.errors) > 0 {
		if _, err := parseCommand(root, args, nil); err != nil && !err.stdout {
			return fail(named, err)
		}
		return fail(named, shapeFailure(named, result.errors[0]))
	}
	matches, err := parseCommand(root, result.argv, nil)
	if err != nil {
		return fail(named, err)
	}
	leaf := matches.leaf()
	return leaf.Command.Run(leaf)
}
