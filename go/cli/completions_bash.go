package cli

import (
	"strconv"
	"strings"
)

func escapeBash(text string) string {
	return strings.ReplaceAll(text, "'", "'\\''")
}

func bashChoicesCall(choicesFn string, values []string) string {
	quoted := make([]string, len(values))
	for i, value := range values {
		quoted[i] = "'" + escapeBash(value) + "'"
	}
	return choicesFn + " \"$cur\" \"$_comp_word\" " + strings.Join(quoted, " ")
}

func bashValueCompletion(kind valueKind, choicesFn string) (string, bool) {
	if kind.choices == nil {
		return "", false
	}
	return bashChoicesCall(choicesFn, kind.choices), true
}

func renderBash(program string, root *descriptor) string {
	safe := sanitize(program)
	choicesFn := "_" + safe + "--choices"
	escaped := escapeBash(program)
	lines := []string{
		"###-begin-" + escaped + "-completions-###",
		"#",
		"# Static completion script for Bash",
		"#",
		"# Installation:",
		"#   " + escaped + " completion bash >> ~/.bashrc",
		"#",
		"",
	}
	lines = append(lines, strings.Split(strings.ReplaceAll(bashHelpers, "@NAME@", safe), "\n")...)
	bashFunction(root, nil, &lines, choicesFn)
	lines = append(lines, "complete -F _"+safe+" "+escaped, "###-end-"+escaped+"-completions-###")
	return strings.Join(lines, "\n")
}

func bashSkipCases(lines *[]string, flag *flagSpec) {
	forms := allFlagForms(flag)
	*lines = append(*lines, "      "+strings.Join(forms, "|")+") _skip_next=1 ;;")
	eq := make([]string, len(forms))
	for i, form := range forms {
		eq[i] = form + "=*"
	}
	*lines = append(*lines, "      "+strings.Join(eq, "|")+") ;;")
}

func bashFunction(cmd *descriptor, parent []string, lines *[]string, choicesFn string) {
	path := appendPath(parent, cmd.name)
	add := func(more ...string) { *lines = append(*lines, more...) }
	add(funcName(path)+"()", "{", "  local cur prev words cword i")
	if len(parent) == 0 {
		add("  local _command_index=0")
	} else {
		add("  local _command_index=\"$1\"")
	}
	add("  _init_completion -n \"$COMP_WORDBREAKS\" || return")
	if len(parent) == 0 {
		add("  local _comp_word=\"$2\"")
	}
	add("")
	var valued []*flagSpec
	for _, flag := range cmd.flags {
		if takesSeparateValue(flag) {
			valued = append(valued, flag)
		}
	}
	if len(valued) > 0 {
		add("  # Flag value completions", "  case \"$prev\" in")
		for _, flag := range valued {
			if completion, ok := bashValueCompletion(flag.kind, choicesFn); ok {
				add("    "+strings.Join(flagFormsWithoutNegation(flag), "|")+")", "      "+completion, "      return", "      ;;")
			}
		}
		add("  esac", "")
	}
	if len(cmd.subcommands) > 0 {
		add("  # Subcommand dispatch", "  local cmd _skip_next=0", "  for ((i = _command_index + 1; i < cword; i++)); do", "    if (( _skip_next )); then", "      _skip_next=0", "      continue", "    fi", "    case \"${words[i]}\" in")
		for _, flag := range valued {
			bashSkipCases(lines, flag)
		}
		for _, sub := range cmd.subcommands {
			add("      "+sub.name+")", "        "+funcName(appendPath(path, sub.name))+" \"$i\"", "        return", "        ;;")
		}
		add("    esac", "  done", "")
	}
	if len(cmd.flags) > 0 {
		used := make([]string, len(cmd.flags))
		for i := range cmd.flags {
			used[i] = "_used_" + strconv.Itoa(i) + "=\"\""
		}
		add("  local "+strings.Join(used, " "), "  for ((i = 1; i < cword; i++)); do", "    case \"${words[i]%%=*}\" in")
		for i, flag := range cmd.flags {
			add("      " + strings.Join(allFlagForms(flag), "|") + ") _used_" + strconv.Itoa(i) + "=1 ;;")
		}
		add("    esac", "  done", "  local _filtered_flags=\"\"")
		for i, flag := range cmd.flags {
			guard := ""
			if !flag.repeatable {
				guard = "[[ -n \"$_used_" + strconv.Itoa(i) + "\" ]] || "
			}
			add("  " + guard + "_filtered_flags+=\" " + strings.Join(allFlagForms(flag), " ") + "\"")
		}
		add("")
	}
	if len(cmd.flags) > 0 || len(cmd.subcommands) > 0 {
		add("  # Complete flags (filtered) and subcommands", "  if [[ \"$cur\" == -* ]]; then")
		if len(cmd.flags) > 0 {
			add("    COMPREPLY=( $(compgen -W \"$_filtered_flags\" -- \"$cur\") )")
		}
		add("    return", "  fi", "")
	}
	type completed struct {
		index      int
		arg        *argSpec
		completion string
	}
	var args []completed
	for i, arg := range cmd.arguments {
		if completion, ok := bashValueCompletion(arg.kind, choicesFn); ok {
			args = append(args, completed{i, arg, completion})
		}
	}
	if len(args) > 0 {
		add("  # Positional argument completions", "  local _position=0 _skip_next=0 _end_of_options=0", "  for ((i = _command_index + 1; i < cword; i++)); do", "    if (( _skip_next )); then", "      _skip_next=0", "      continue", "    fi", "    if (( _end_of_options )); then", "      ((_position += 1))", "      continue", "    fi", "    case \"${words[i]}\" in", "      --) _end_of_options=1 ;;")
		for _, flag := range cmd.flags {
			if takesSeparateValue(flag) {
				bashSkipCases(lines, flag)
			} else {
				add("      " + strings.Join(allFlagForms(flag), "|") + ") ;;")
			}
		}
		add("      -*) ;;", "      *) ((_position += 1)) ;;", "    esac", "  done", "  case \"$_position\" in")
		for _, c := range args {
			if c.arg.variadic {
				continue
			}
			add("    "+strconv.Itoa(c.index)+")", "      "+c.completion, "      return", "      ;;")
		}
		add("  esac")
		for _, c := range args {
			if c.arg.variadic {
				add("  if (( _position >= "+strconv.Itoa(c.index)+" )); then", "    "+c.completion, "    return", "  fi")
				break
			}
		}
	} else if len(cmd.subcommands) > 0 {
		names := make([]string, len(cmd.subcommands))
		for i, sub := range cmd.subcommands {
			names[i] = sub.name
		}
		add("  " + bashChoicesCall(choicesFn, names))
	}
	add("}", "")
	for _, sub := range cmd.subcommands {
		bashFunction(sub, path, lines, choicesFn)
	}
}
