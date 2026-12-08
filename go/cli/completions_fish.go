package cli

import "strings"

func escapeFish(text string) string {
	return strings.NewReplacer("\\", "\\\\", "'", "\\'").Replace(text)
}

func fishChoices(values []string) string {
	out := make([]string, len(values))
	for i, value := range values {
		out[i] = escapeFish(escapeChoice(value))
	}
	return strings.Join(out, " ")
}

func fishUnused(flag *flagSpec) string {
	var parts []string
	for _, alias := range flag.aliases {
		if len([]rune(alias)) == 1 {
			parts = append(parts, "-s "+alias)
		}
	}
	parts = append(parts, flag.name)
	for _, alias := range flag.aliases {
		if len([]rune(alias)) > 1 {
			parts = append(parts, alias)
		}
	}
	if neg := negation(flag); neg != "" {
		parts = append(parts, neg)
	}
	return "not __fish_contains_opt " + strings.Join(parts, " ")
}

func renderFish(program string, root *descriptor) string {
	lines := []string{
		"###-begin-" + program + "-completions-###",
		"#",
		"# Static completion script for Fish",
		"#",
		"# Installation:",
		"#   " + program + " completion fish > ~/.config/fish/completions/" + program + ".fish",
		"#",
		"",
	}
	fishCommand(program, root, nil, &lines)
	lines = append(lines, "", "###-end-"+program+"-completions-###")
	return strings.Join(lines, "\n")
}

func fishCommand(program string, cmd *descriptor, parent []string, lines *[]string) {
	var children []string
	for _, sub := range cmd.subcommands {
		children = append(children, sub.name)
	}
	condition := ""
	switch {
	case len(parent) == 0 && len(children) > 0:
		condition = "__fish_use_subcommand"
	case len(parent) > 0:
		seen := make([]string, len(parent))
		for i, name := range parent {
			seen[i] = "__fish_seen_subcommand_from " + name
		}
		condition = strings.Join(seen, "; and ")
		if len(children) > 0 {
			condition += "; and not __fish_seen_subcommand_from " + strings.Join(children, " ")
		}
	}
	start := func() []string {
		parts := []string{"complete -c " + program}
		if condition != "" {
			parts = append(parts, "-n '"+condition+"'")
		}
		return parts
	}
	add := func(parts []string) { *lines = append(*lines, strings.Join(parts, " ")) }
	add(append(start(), "-f"))
	for _, sub := range cmd.subcommands {
		parts := append(start(), "-f -a '"+escapeFish(sub.name)+"'")
		if sub.description != "" {
			parts = append(parts, "-d '"+escapeFish(sub.description)+"'")
		}
		add(parts)
	}
	disableDesc := func(flag *flagSpec) string {
		return "-d '" + escapeFish("Disable "+flag.name) + "'"
	}
	for _, flag := range cmd.flags {
		dedup := ""
		switch {
		case flag.repeatable:
		case takesSeparateValue(flag):
			dedup = "begin; " + fishUnused(flag) + "; or contains -- (commandline -poc)[-1] " + strings.Join(flagFormsWithoutNegation(flag), " ") + "; end"
		default:
			dedup = fishUnused(flag)
		}
		flagCondition := condition
		switch {
		case condition == "":
			flagCondition = dedup
		case dedup != "":
			flagCondition = condition + "; and " + dedup
		}
		parts := []string{"complete -c " + program}
		if flagCondition != "" {
			parts = append(parts, "-n '"+flagCondition+"'")
		}
		parts = append(parts, "-l "+flag.name)
		for _, alias := range flag.aliases {
			if len([]rune(alias)) == 1 {
				parts = append(parts, "-s "+alias)
			} else {
				parts = append(parts, "-l "+alias)
			}
		}
		if flag.description != "" {
			parts = append(parts, "-d '"+escapeFish(flag.description)+"'")
		}
		if takesSeparateValue(flag) {
			if flag.kind.choices != nil {
				parts = append(parts, "-r -f -a '"+fishChoices(flag.kind.choices)+"'")
			} else {
				parts = append(parts, "-r -f")
			}
		}
		add(parts)
		if neg := negation(flag); neg != "" {
			negParts := []string{"complete -c " + program}
			if flagCondition != "" {
				negParts = append(negParts, "-n '"+flagCondition+"'")
			}
			negParts = append(negParts, "-l "+neg)
			if flag.description != "" {
				negParts = append(negParts, disableDesc(flag))
			}
			add(negParts)
		}
	}
	if len(cmd.flags) > 0 {
		notDash := "not string match -q -- \"-*\" (commandline -ct)"
		bareBase := notDash
		if condition != "" {
			bareBase = condition + "; and " + notDash
		}
		for _, flag := range cmd.flags {
			bare := bareBase
			if !flag.repeatable {
				bare = bareBase + "; and " + fishUnused(flag)
			}
			parts := []string{"complete -c " + program, "-n '" + bare + "'", "-f -a '--" + flag.name + "'"}
			if flag.description != "" {
				parts = append(parts, "-d '"+escapeFish(flag.description)+"'")
			}
			add(parts)
			if neg := negation(flag); neg != "" {
				negParts := []string{"complete -c " + program, "-n '" + bare + "'", "-f -a '--" + neg + "'"}
				if flag.description != "" {
					negParts = append(negParts, disableDesc(flag))
				}
				add(negParts)
			}
		}
	}
	for _, arg := range cmd.arguments {
		if arg.kind.choices != nil {
			parts := append(start(), "-r -f -a '"+fishChoices(arg.kind.choices)+"'")
			if arg.description != "" {
				parts = append(parts, "-d '"+escapeFish(arg.description)+"'")
			}
			add(parts)
		}
	}
	for _, sub := range cmd.subcommands {
		fishCommand(program, sub, appendPath(parent, sub.name), lines)
	}
}
