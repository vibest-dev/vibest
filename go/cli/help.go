package cli

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
)

const usageSeparator = "\n       "

type style struct {
	color bool
}

func (s style) literal(text string) string {
	if !s.color {
		return text
	}
	return "\x1b[1m" + text + "\x1b[0m"
}

func (s style) header(text string) string {
	if !s.color {
		return text
	}
	return "\x1b[1m\x1b[4m" + text + "\x1b[0m"
}

func valueRender(arg *Arg, required bool) string {
	name := arg.ValueName
	if name == "" {
		name = arg.ID
	}
	count := max(arg.Min, 1)
	parts := make([]string, count)
	for n := range parts {
		if arg.positional() && (!required || arg.Min <= n) {
			parts[n] = "[" + name + "]"
		} else {
			parts[n] = "<" + name + ">"
		}
	}
	rendered := strings.Join(parts, " ")
	if count < arg.Max || (arg.positional() && arg.Action == Append) {
		rendered += "..."
	}
	return rendered
}

func argSuffix(arg *Arg, required bool) string {
	switch {
	case arg.takesValue() && !arg.positional():
		return " " + valueRender(arg, required)
	case arg.positional():
		return valueRender(arg, required)
	}
	return ""
}

func argStyled(s style, arg *Arg, required bool) string {
	head := ""
	switch {
	case arg.Long != "":
		head = s.literal("--" + arg.Long)
	case arg.Short != 0:
		head = s.literal("-" + string(arg.Short))
	}
	return head + argSuffix(arg, required)
}

func argText(arg *Arg) string {
	return argStyled(style{}, arg, arg.Required)
}

func displayWidth(text string) int {
	width := 0
	control := false
	for _, ch := range text {
		if ch < 0x20 || ch == 0x7f {
			control = true
		} else if control && ch == 'm' {
			control = false
			continue
		}
		if !control {
			width++
		}
	}
	return width
}

type orderedSet struct {
	items []string
	seen  map[string]bool
}

func (o *orderedSet) add(item string) {
	if o.seen == nil {
		o.seen = map[string]bool{}
	}
	if !o.seen[item] {
		o.seen[item] = true
		o.items = append(o.items, item)
	}
}

func requiredIDs(cmd *Command) []string {
	var ids []string
	for _, arg := range cmd.Args {
		if arg.Required {
			ids = append(ids, arg.ID)
		}
	}
	return ids
}

func needsOptionsTag(cmd *Command) bool {
	for _, arg := range cmd.options() {
		if arg.Long == "help" || arg.Long == "version" || arg.Action == HelpLong || arg.Action == PrintVersion {
			continue
		}
		if arg.Hide || arg.Required {
			continue
		}
		return true
	}
	return false
}

func writeUsageArgs(s style, cmd *Command, used []string, forceOptional bool) string {
	var opts orderedSet
	positional := map[int]string{}
	maxIndex := 0
	for _, id := range append(requiredIDs(cmd), used...) {
		arg := cmd.find(id)
		if arg == nil {
			continue
		}
		styled := argStyled(s, arg, !forceOptional)
		if arg.positional() {
			positional[arg.index] = styled
			maxIndex = max(maxIndex, arg.index)
		} else {
			opts.add(styled)
		}
	}
	for _, pos := range cmd.positionals() {
		if pos.Hide {
			continue
		}
		maxIndex = max(maxIndex, pos.index)
		if existing, ok := positional[pos.index]; ok {
			if pos.Last {
				positional[pos.index] = s.literal("--") + " " + existing
			}
		} else if pos.Last {
			positional[pos.index] = s.literal("[--") + " " + argStyled(s, pos, true) + s.literal("]")
		} else {
			positional[pos.index] = argStyled(s, pos, false)
		}
		if pos.Last && forceOptional {
			delete(positional, pos.index)
		}
	}
	var out strings.Builder
	if !forceOptional {
		for _, opt := range opts.items {
			out.WriteString(opt + " ")
		}
	}
	for index := 0; index <= maxIndex; index++ {
		if text, ok := positional[index]; ok {
			out.WriteString(text + " ")
		}
	}
	return out.String()
}

func writeArgUsage(s style, cmd *Command, used []string, includeRequired bool) string {
	out := s.literal(cmd.binName) + " "
	if len(used) == 0 && needsOptionsTag(cmd) {
		out += "[OPTIONS] "
	}
	return out + writeUsageArgs(s, cmd, used, !includeRequired)
}

func usageBody(s style, cmd *Command, used []string) string {
	if len(used) > 0 {
		out := writeArgUsage(s, cmd, used, true)
		if cmd.SubcommandRequired {
			out += "<COMMAND>"
		}
		return strings.TrimRight(out, " \n\t")
	}
	out := writeArgUsage(s, cmd, nil, true)
	if len(cmd.visibleSubcommands()) > 0 {
		switch {
		case cmd.ArgsConflictWithSubcommands:
			out = strings.TrimRight(out, " \n\t") + usageSeparator + s.literal(cmd.binName) + " <COMMAND>"
		case cmd.SubcommandRequired:
			out += "<COMMAND>"
		default:
			out += "[COMMAND]"
		}
	}
	return strings.TrimRight(out, " \n\t")
}

func usageLine(s style, cmd *Command, used []string) string {
	return s.header("Usage:") + " " + usageBody(s, cmd, used)
}

func specValues(arg *Arg, long bool) string {
	var specs []string
	if arg.takesValue() && len(arg.Defaults) > 0 {
		var shown []string
		for _, value := range arg.Defaults {
			if value == "" || strings.ContainsFunc(value, isWhitespace) {
				value = strconv.Quote(value)
			}
			shown = append(shown, value)
		}
		specs = append(specs, "[default: "+strings.Join(shown, " ")+"]")
	}
	if len(arg.Choices) > 0 {
		specs = append(specs, "[possible values: "+strings.Join(arg.Choices, ", ")+"]")
	}
	if long {
		return strings.Join(specs, "\n")
	}
	return strings.Join(specs, " ")
}

func isWhitespace(ch rune) bool {
	return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f' || ch == 0x85 || ch == 0xa0 || ch == 0x1680 || (ch >= 0x2000 && ch <= 0x200a) || ch == 0x2028 || ch == 0x2029 || ch == 0x202f || ch == 0x205f || ch == 0x3000
}

func wrapsToNextLine(longest int, helpWidth int) bool {
	const termWidth = 100
	taken := longest + 4
	return termWidth >= taken && float32(taken)/float32(termWidth) > 0.40 && helpWidth > termWidth-taken
}

type helpWriter struct {
	out  strings.Builder
	s    style
	long bool
}

func (w *helpWriter) helpText(arg *Arg, about, specs string, nextLine bool, longest int) {
	if nextLine {
		w.out.WriteString("\n  " + strings.Repeat(" ", 8))
	}
	spaces := longest + 4
	if nextLine {
		spaces = 10
	}
	help := about
	helpEmpty := help == ""
	nextLineSpecs := w.long && arg != nil
	if specs != "" && !nextLineSpecs {
		if !helpEmpty {
			help += " "
		}
		help += specs
		helpEmpty = help == ""
	}
	indent := "\n" + strings.Repeat(" ", spaces)
	w.out.WriteString(strings.ReplaceAll(help, "\n", indent))
	if specs != "" && nextLineSpecs {
		text := specs
		if !helpEmpty {
			text = "\n\n" + text
		}
		w.out.WriteString(strings.ReplaceAll(text, "\n", indent))
	}
}

func (w *helpWriter) argHelpNextLine(arg *Arg, longest int) bool {
	if w.long {
		return true
	}
	return wrapsToNextLine(longest, displayWidth(arg.Help)+displayWidth(specValues(arg, false)))
}

func (w *helpWriter) writeArgs(args []*Arg) {
	longest := 2
	for _, arg := range args {
		width := displayWidth(argText(arg))
		if arg.Long != "" {
			width += 4
		}
		longest = max(longest, width)
	}
	nextLine := false
	for _, arg := range args {
		if w.argHelpNextLine(arg, longest) {
			nextLine = true
		}
	}
	for i, arg := range args {
		if i != 0 {
			w.out.WriteString("\n")
			if nextLine && w.long {
				w.out.WriteString("\n")
			}
		}
		w.out.WriteString("  ")
		if arg.Short != 0 {
			w.out.WriteString(w.s.literal("-" + string(arg.Short)))
		} else if arg.Long != "" {
			w.out.WriteString("    ")
		}
		if arg.Long != "" {
			if arg.Short != 0 {
				w.out.WriteString(", ")
			}
			w.out.WriteString(w.s.literal("--" + arg.Long))
		}
		w.out.WriteString(argSuffix(arg, arg.Required))
		if !w.long && !nextLine {
			width := displayWidth(argText(arg))
			padding := 2
			if arg.positional() {
				padding = longest + 2 - width
			} else {
				pad := 2
				if arg.Long == "" {
					pad = 6
				}
				padding = longest + pad - (width + 4)
			}
			w.out.WriteString(strings.Repeat(" ", padding))
		}
		w.helpText(arg, arg.Help, specValues(arg, w.long), nextLine, longest)
	}
}

func subcommandSpecs(sub *Command) string {
	if len(sub.Aliases) == 0 {
		return ""
	}
	label := "aliases"
	if len(sub.Aliases) == 1 {
		label = "alias"
	}
	return "[" + label + ": " + strings.Join(sub.Aliases, ", ") + "]"
}

func subcommandAbout(sub *Command) string {
	if sub.About != "" {
		return sub.About
	}
	return sub.LongAbout
}

func (w *helpWriter) writeSubcommands(cmd *Command) {
	subs := cmd.helpSubcommands()
	longest := 2
	for _, sub := range subs {
		longest = max(longest, displayWidth(sub.Name))
	}
	nextLine := false
	for _, sub := range subs {
		if wrapsToNextLine(longest, displayWidth(subcommandAbout(sub))+displayWidth(subcommandSpecs(sub))) {
			nextLine = true
		}
	}
	for i, sub := range subs {
		if i > 0 {
			w.out.WriteString("\n")
		}
		w.out.WriteString("  " + w.s.literal(sub.Name))
		if !nextLine {
			w.out.WriteString(strings.Repeat(" ", longest+2-displayWidth(sub.Name)))
		}
		w.helpText(nil, subcommandAbout(sub), subcommandSpecs(sub), nextLine, longest)
	}
}

func sortedOptions(cmd *Command) []*Arg {
	var out []*Arg
	for _, arg := range cmd.options() {
		if !arg.Hide {
			out = append(out, arg)
		}
	}
	return out
}

func sortedPositionals(cmd *Command) []*Arg {
	var out []*Arg
	for _, arg := range cmd.positionals() {
		if !arg.Hide {
			out = append(out, arg)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].index < out[j].index })
	return out
}

func renderHelp(cmd *Command, s style, long bool) string {
	w := &helpWriter{s: s, long: long}
	about := cmd.About
	if long && cmd.LongAbout != "" {
		about = cmd.LongAbout
	}
	if about != "" {
		w.out.WriteString(about + "\n")
	}
	w.out.WriteString("\n" + s.header("Usage:") + " " + usageBody(s, cmd, nil))
	positionals := sortedPositionals(cmd)
	options := sortedOptions(cmd)
	subs := cmd.visibleSubcommands()
	if len(positionals) > 0 || len(options) > 0 || len(subs) > 0 {
		w.out.WriteString("\n\n")
		first := true
		section := func(title string) {
			if !first {
				w.out.WriteString("\n\n")
			}
			first = false
			w.out.WriteString(s.header(title+":") + "\n")
		}
		if len(subs) > 0 {
			section("Commands")
			w.writeSubcommands(cmd)
		}
		if len(positionals) > 0 {
			section("Arguments")
			w.writeArgs(positionals)
		}
		if len(options) > 0 {
			section("Options")
			w.writeArgs(options)
		}
	}
	if cmd.AfterHelp != "" {
		w.out.WriteString("\n\n" + cmd.AfterHelp)
	}
	text := w.out.String()
	if i := strings.IndexByte(text, '\n'); i >= 0 && strings.TrimSpace(text[:i+1]) == "" {
		text = text[i+1:]
	}
	return strings.TrimRightFunc(text, isWhitespace) + "\n"
}

func renderVersion(root *Command) string {
	return fmt.Sprintf("%s %s\n", root.Name, root.version)
}
