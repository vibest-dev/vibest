package cli

import "strings"

var builtinNames = [2]struct {
	long  string
	short string
}{{"help", "h"}, {"version", "v"}}

type token struct {
	flag     bool
	name     string
	long     bool
	value    string
	hasValue bool
}

func boolWord(text string) (bool, bool) {
	switch text {
	case "true", "yes", "on", "1", "y":
		return true, true
	case "false", "no", "off", "0", "n":
		return false, true
	}
	return false, false
}

func negativeNumber(word string) bool {
	unsigned, ok := strings.CutPrefix(word, "-")
	return ok && !strings.HasPrefix(unsigned, "+") && !strings.HasPrefix(unsigned, "-") && decimal(unsigned, true)
}

func lex(words []string) ([]token, []string) {
	end := len(words)
	for i, word := range words {
		if word == "--" {
			end = i
			break
		}
	}
	var trailing []string
	if end < len(words) {
		trailing = append(trailing, words[end+1:]...)
	}
	var out []token
	for _, word := range words[:end] {
		switch {
		case !strings.HasPrefix(word, "-") || word == "-" || negativeNumber(word):
			out = append(out, token{name: word})
		case strings.HasPrefix(word, "--"):
			long := word[2:]
			name, value, hasValue := strings.Cut(long, "=")
			if hasValue && name == "" {
				out = append(out, token{name: word})
			} else {
				out = append(out, token{flag: true, name: name, long: true, value: value, hasValue: hasValue})
			}
		default:
			flags, value, hasValue := strings.Cut(word[1:], "=")
			if flags == "" {
				out = append(out, token{flag: true, value: value, hasValue: hasValue})
				continue
			}
			runes := []rune(flags)
			for i, ch := range runes {
				last := i == len(runes)-1
				out = append(out, token{flag: true, name: string(ch), value: value, hasValue: hasValue && last})
			}
		}
	}
	return out, trailing
}

func isSwitch(arg *Arg) bool {
	return arg.Action == SetTrue
}

func grammarFlags(cmd *Command) []*Arg {
	var out []*Arg
	for _, arg := range cmd.Args {
		if !arg.positional() && arg.Action != HelpLong && arg.Action != PrintVersion {
			out = append(out, arg)
		}
	}
	return out
}

func namedArg(arg *Arg, name string) bool {
	return arg.Long == name || (arg.Short != 0 && string(arg.Short) == name)
}

func resolveFlag(flags []*Arg, name string, long bool) (*Arg, bool) {
	if long {
		for _, arg := range flags {
			if arg.Long == name {
				return arg, false
			}
		}
		if target, ok := strings.CutPrefix(name, "no-"); ok {
			for _, arg := range flags {
				if isSwitch(arg) && arg.Long == target {
					return arg, true
				}
			}
		}
	}
	for _, arg := range flags {
		if namedArg(arg, name) {
			return arg, false
		}
	}
	return nil, false
}

func builtinSlot(name string, long bool) (int, bool, bool) {
	for slot, builtin := range builtinNames {
		if name == builtin.short || (long && name == builtin.long) {
			return slot, false, true
		}
	}
	if target, ok := strings.CutPrefix(name, "no-"); ok && long {
		for slot, builtin := range builtinNames {
			if target == builtin.long {
				return slot, true, true
			}
		}
	}
	return 0, false, false
}

type takenKind int

const (
	takenValue takenKind = iota
	takenMissing
	takenNegatedWithValue
)

func take(tokens []token, inline string, hasInline, isSwitch, negated bool) (takenKind, string, int) {
	nextBool, hasNextBool := "", false
	if len(tokens) > 0 && !tokens[0].flag {
		if _, ok := boolWord(tokens[0].name); ok {
			nextBool, hasNextBool = tokens[0].name, true
		}
	}
	if negated {
		switch {
		case hasInline:
			return takenNegatedWithValue, inline, 0
		case hasNextBool:
			return takenNegatedWithValue, nextBool, 1
		}
		return takenValue, "false", 0
	}
	if hasInline {
		return takenValue, inline, 0
	}
	if isSwitch {
		if hasNextBool {
			return takenValue, nextBool, 1
		}
		return takenValue, "true", 0
	}
	if len(tokens) > 0 && !tokens[0].flag {
		return takenValue, tokens[0].name, 1
	}
	return takenMissing, "", 0
}

type builtinValue struct {
	value   string
	negated bool
}

type shaped struct {
	path     []string
	builtins [2][]builtinValue
	errors   []string
	argv     []string
}

func shape(root *Command, words []string) *shaped {
	result := &shaped{}
	tokens, trailing := lex(words)
	cmd := root
	given := map[string][]string{}
	var givenOrder []string
	var positional []string
	awaiting := true
	for index := 0; index < len(tokens); {
		tok := tokens[index]
		index++
		if !tok.flag {
			if awaiting {
				if sub := cmd.subcommand(tok.name); sub != nil {
					if len(givenOrder) > 0 {
						result.errors = append(result.errors, "--"+givenOrder[0]+" belongs to '"+cmd.Name+"', not to '"+tok.name+"'")
					}
					result.path = append(result.path, sub.Name)
					cmd = sub
					given = map[string][]string{}
					givenOrder = nil
					positional = nil
					continue
				}
				if len(cmd.positionals()) == 0 && len(cmd.Subcommands) > 0 {
					result.errors = append(result.errors, "unrecognized subcommand '"+tok.name+"'")
				}
				awaiting = false
			}
			positional = append(positional, tok.name)
			continue
		}
		if arg, negated := resolveFlag(grammarFlags(cmd), tok.name, tok.long); arg != nil {
			kind, value, used := take(tokens[index:], tok.value, tok.hasValue, isSwitch(arg), negated)
			index += used
			switch kind {
			case takenValue:
				if _, ok := given[arg.ID]; !ok {
					givenOrder = append(givenOrder, arg.ID)
				}
				given[arg.ID] = append(given[arg.ID], value)
			case takenMissing:
				result.errors = append(result.errors, "a value is required for '--"+arg.ID+"' but none was supplied")
			case takenNegatedWithValue:
				result.errors = append(result.errors, "--no-"+arg.ID+" takes no value, got '"+value+"'")
			}
			continue
		}
		if slot, negated, ok := builtinSlot(tok.name, tok.long); ok {
			kind, value, used := take(tokens[index:], tok.value, tok.hasValue, true, negated)
			index += used
			switch kind {
			case takenNegatedWithValue:
				result.builtins[slot] = append(result.builtins[slot], builtinValue{value: value, negated: true})
			case takenMissing:
				result.builtins[slot] = append(result.builtins[slot], builtinValue{value: "true"})
			default:
				result.builtins[slot] = append(result.builtins[slot], builtinValue{value: value})
			}
			continue
		}
		shown := "-" + tok.name
		if tok.long {
			shown = "--" + tok.name
		}
		result.errors = append(result.errors, "unexpected argument '"+shown+"' found")
	}
	positional = append(positional, trailing...)
	result.argv = canonicalArgv(cmd, result.path, given, positional, &result.errors)
	return result
}

func canonicalArgv(cmd *Command, path []string, given map[string][]string, positional []string, errs *[]string) []string {
	argv := append([]string{}, path...)
	for _, arg := range grammarFlags(cmd) {
		values, ok := given[arg.ID]
		if !ok {
			continue
		}
		long := arg.Long
		if long == "" {
			long = arg.ID
		}
		if arg.Action != Append && len(values) > 1 {
			*errs = append(*errs, "the argument '--"+long+"' cannot be used multiple times")
			continue
		}
		if isSwitch(arg) {
			if len(values) == 0 {
				continue
			}
			set, ok := boolWord(values[0])
			switch {
			case !ok:
				*errs = append(*errs, "invalid value '"+values[0]+"' for '--"+long+"': expected true or false")
			case set:
				argv = append(argv, "--"+long)
			}
			continue
		}
		for _, value := range values {
			argv = append(argv, "--"+long+"="+value)
		}
	}
	leading := 0
	positionals := cmd.positionals()
	hasLast := false
	for _, arg := range positionals {
		hasLast = hasLast || arg.Last
	}
	if hasLast {
		for _, arg := range positionals {
			if !arg.Last {
				leading++
			}
		}
		leading = min(leading, len(positional))
	}
	argv = append(argv, positional[:leading]...)
	if len(positional) > leading {
		argv = append(argv, "--")
		argv = append(argv, positional[leading:]...)
	}
	return argv
}

func builtinFlag(words []string) bool {
	result := shape(rootCommand(), words)
	return len(result.builtins[0]) > 0 || len(result.builtins[1]) > 0
}
