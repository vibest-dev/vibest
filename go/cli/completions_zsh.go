package cli

import "strings"

func escapeZsh(text string) string {
	return strings.NewReplacer("\\", "\\\\", "'", "'\\''", ":", "\\:").Replace(text)
}

func escapeZshExplanation(text string) string {
	return strings.ReplaceAll(escapeZsh(text), "]", "\\]")
}

func zshChoices(values []string) string {
	out := make([]string, len(values))
	for i, value := range values {
		out[i] = strings.ReplaceAll(escapeChoice(value), "'", "'\\''")
	}
	return strings.Join(out, " ")
}

func zshFlagSpecs(flag *flagSpec) []string {
	desc := ""
	if flag.description != "" {
		desc = "[" + escapeZshExplanation(flag.description) + "]"
	}
	action := ":value:"
	switch {
	case flag.kind.boolean:
		action = ""
	case flag.kind.choices != nil:
		action = ":value:(" + zshChoices(flag.kind.choices) + ")"
	case flag.kind.integer:
		action = ":integer:"
	}
	excl := "*"
	if !flag.repeatable {
		excl = "(" + strings.Join(allFlagForms(flag), " ") + ")"
	}
	specs := []string{"'" + excl + "--" + flag.name + desc + action + "'"}
	for _, alias := range flag.aliases {
		specs = append(specs, "'"+excl+dash(alias)+desc+action+"'")
	}
	if neg := negation(flag); neg != "" {
		negDesc := ""
		if flag.description != "" {
			negDesc = "[" + escapeZshExplanation("Disable "+flag.name) + "]"
		}
		specs = append(specs, "'"+excl+"--"+neg+negDesc+"'")
	}
	return specs
}

func zshArgSpec(arg *argSpec) string {
	desc := arg.name
	if arg.description != "" {
		desc = escapeZsh(arg.description)
	}
	action := ""
	if arg.kind.choices != nil {
		action = "(" + zshChoices(arg.kind.choices) + ")"
	}
	prefix := ""
	if arg.variadic {
		prefix = "*"
	}
	return "'" + prefix + ":" + desc + ":" + action + "'"
}

func renderZsh(program string, root *descriptor) string {
	safe := sanitize(program)
	lines := []string{
		"#compdef " + program,
		"###-begin-" + program + "-completions-###",
		"#",
		"# Static completion script for Zsh",
		"#",
		"# Installation:",
		"#   " + program + " completion zsh > ~/.zsh/completions/_" + program,
		"#   then add ~/.zsh/completions to your fpath",
		"#",
		"",
	}
	zshFunction(root, nil, &lines)
	lines = append(lines,
		"# Handle both direct invocation and autoload",
		"if [[ \"${zsh_eval_context[-1]}\" == \"loadautofunc\" ]]; then",
		"  _"+safe+" \"$@\"",
		"else",
		"  compdef _"+safe+" "+program,
		"fi",
		"###-end-"+program+"-completions-###",
	)
	return strings.Join(lines, "\n")
}

func zshFunction(cmd *descriptor, parent []string, lines *[]string) {
	path := appendPath(parent, cmd.name)
	add := func(more ...string) { *lines = append(*lines, more...) }
	add(funcName(path) + "() {")
	if len(cmd.subcommands) > 0 {
		add("  local context state state_descr line", "  typeset -A opt_args", "", "  local -a commands", "  commands=(")
		for _, sub := range cmd.subcommands {
			desc := ""
			if sub.description != "" {
				desc = escapeZsh(sub.description)
			}
			add("    '" + escapeZsh(sub.name) + ":" + desc + "'")
		}
		add("  )", "", "  local -a specs", "  specs=(")
		for _, flag := range cmd.flags {
			for _, spec := range zshFlagSpecs(flag) {
				add("    " + spec)
			}
		}
		if len(cmd.arguments) > 0 {
			add("    -", "    parent-arguments")
			for _, arg := range cmd.arguments {
				add("    " + zshArgSpec(arg))
			}
			add("    -", "    subcommands")
		}
		add("    '1:command:->command'", "    '*::arg:->args'", "  )", "", "  _arguments -C \"${specs[@]}\"", "", "  case \"$state\" in", "    command)", "      _describe -t commands 'commands' commands", "      ;;", "    args)", "      case \"$words[1]\" in")
		for _, sub := range cmd.subcommands {
			add("        "+sub.name+")", "          "+funcName(appendPath(path, sub.name)), "          ;;")
		}
		add("      esac", "      ;;", "  esac")
	} else {
		var specs []string
		for _, flag := range cmd.flags {
			specs = append(specs, zshFlagSpecs(flag)...)
		}
		for _, arg := range cmd.arguments {
			specs = append(specs, zshArgSpec(arg))
		}
		if len(specs) > 0 {
			add("  local -a specs", "  specs=(")
			for _, spec := range specs {
				add("    " + spec)
			}
			add("  )", "  _arguments \"${specs[@]}\"")
		}
	}
	add("}", "")
	for _, sub := range cmd.subcommands {
		zshFunction(sub, path, lines)
	}
}
