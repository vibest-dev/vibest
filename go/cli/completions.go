package cli

import (
	_ "embed"
	"strings"
)

//go:embed completions_bash.sh
var bashHelpers string

type valueKind struct {
	boolean bool
	integer bool
	choices []string
}

type flagSpec struct {
	name        string
	aliases     []string
	description string
	kind        valueKind
	repeatable  bool
}

type argSpec struct {
	name        string
	description string
	kind        valueKind
	variadic    bool
}

type descriptor struct {
	name        string
	description string
	flags       []*flagSpec
	arguments   []*argSpec
	subcommands []*descriptor
}

func completionRun(m *Matches) int {
	shell, _ := m.Value("shell")
	root := completionRoot()
	switch shell {
	case "bash":
		WriteStdout(renderBash("vibest", root))
	case "zsh":
		WriteStdout(renderZsh("vibest", root))
	default:
		WriteStdout(renderFish("vibest", root))
	}
	return 0
}

func completionRoot() *descriptor {
	return describe(finish(visibleCommand()), "vibest")
}

func kindOf(arg *Arg) valueKind {
	switch {
	case isSwitch(arg):
		return valueKind{boolean: true}
	case len(arg.Choices) > 0:
		return valueKind{choices: arg.Choices}
	case arg.ValueName == "integer":
		return valueKind{integer: true}
	}
	return valueKind{}
}

func repeated(arg *Arg) bool {
	return arg.Action == Append || arg.Max > 1
}

func negationOfSwitch(cmd *Command, arg *Arg) bool {
	base, ok := strings.CutPrefix(arg.Long, "no-")
	if !ok {
		return false
	}
	for _, other := range cmd.Args {
		if other.Long == base && isSwitch(other) {
			return true
		}
	}
	return false
}

func describe(cmd *Command, name string) *descriptor {
	d := &descriptor{name: name, description: cmd.About}
	for _, sub := range cmd.visibleSubcommands() {
		d.subcommands = append(d.subcommands, describe(sub, sub.Name))
		for _, alias := range sub.Aliases {
			d.subcommands = append(d.subcommands, describe(sub, alias))
		}
	}
	for _, arg := range cmd.Args {
		if arg.Hide || arg.ID == "help" || arg.ID == "version" {
			continue
		}
		if arg.positional() {
			d.arguments = append(d.arguments, &argSpec{name: arg.ID, description: arg.Help, kind: kindOf(arg), variadic: repeated(arg)})
			continue
		}
		if negationOfSwitch(cmd, arg) {
			continue
		}
		var aliases []string
		if arg.Short != 0 {
			aliases = append(aliases, string(arg.Short))
		}
		d.flags = append(d.flags, &flagSpec{name: arg.Long, aliases: aliases, description: arg.Help, kind: kindOf(arg), repeatable: repeated(arg)})
	}
	return d
}

func negation(flag *flagSpec) string {
	if flag.kind.boolean {
		return "no-" + flag.name
	}
	return ""
}

func takesSeparateValue(flag *flagSpec) bool {
	return !flag.kind.boolean
}

func asciiAlnum(ch rune) bool {
	return ch >= '0' && ch <= '9' || ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z'
}

func sanitize(text string) string {
	var out strings.Builder
	for _, ch := range text {
		if asciiAlnum(ch) || ch == '_' {
			out.WriteRune(ch)
		} else {
			out.WriteByte('_')
		}
	}
	return out.String()
}

func funcName(segments []string) string {
	parts := make([]string, len(segments))
	for i, segment := range segments {
		parts[i] = sanitize(segment)
	}
	return "_" + strings.Join(parts, "_")
}

func dash(alias string) string {
	if len([]rune(alias)) == 1 {
		return "-" + alias
	}
	return "--" + alias
}

func flagFormsWithoutNegation(flag *flagSpec) []string {
	forms := []string{"--" + flag.name}
	for _, alias := range flag.aliases {
		forms = append(forms, dash(alias))
	}
	return forms
}

func allFlagForms(flag *flagSpec) []string {
	forms := flagFormsWithoutNegation(flag)
	if neg := negation(flag); neg != "" {
		forms = append(forms, "--"+neg)
	}
	return forms
}

func escapeChoice(text string) string {
	var out strings.Builder
	for _, ch := range text {
		if asciiAlnum(ch) || strings.ContainsRune("_.,/@%+-", ch) {
			out.WriteRune(ch)
		} else {
			out.WriteString("\\" + string(ch))
		}
	}
	return out.String()
}

func appendPath(path []string, name string) []string {
	return append(append([]string{}, path...), name)
}
