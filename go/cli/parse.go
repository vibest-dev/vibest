package cli

import (
	"errors"
	"strings"
)

type Matches struct {
	Command  *Command
	Path     []string
	values   map[string][]string
	explicit map[string]bool
	order    []string
	sub      *Matches
}

func newMatches(cmd *Command, path []string) *Matches {
	return &Matches{Command: cmd, Path: path, values: map[string][]string{}, explicit: map[string]bool{}}
}

func (m *Matches) Value(id string) (string, bool) {
	values, ok := m.values[id]
	if !ok || len(values) == 0 {
		return "", false
	}
	return values[0], true
}

func (m *Matches) Values(id string) []string {
	return m.values[id]
}

func (m *Matches) Flag(id string) bool {
	value, _ := m.Value(id)
	return value == "true"
}

func (m *Matches) Present(id string) bool {
	return m.explicit[id]
}

func (m *Matches) contains(id string) bool {
	_, ok := m.values[id]
	return ok
}

func (m *Matches) remove(id string) bool {
	if !m.contains(id) {
		return false
	}
	delete(m.values, id)
	delete(m.explicit, id)
	for i, existing := range m.order {
		if existing == id {
			m.order = append(m.order[:i], m.order[i+1:]...)
			break
		}
	}
	return true
}

func (m *Matches) start(id string, explicit bool) {
	if !m.contains(id) {
		m.values[id] = []string{}
		m.order = append(m.order, id)
	}
	m.explicit[id] = explicit
}

func (m *Matches) explicitIDs() []string {
	var out []string
	for _, id := range m.order {
		if m.explicit[id] {
			out = append(out, id)
		}
	}
	return out
}

func (m *Matches) leaf() *Matches {
	for m.sub != nil {
		m = m.sub
	}
	return m
}

var errEmptyValue = errors.New("empty value")

type identifier int

const (
	identLong identifier = iota
	identShort
	identIndex
	identNone
)

type pendingValues struct {
	arg    *Arg
	ident  identifier
	values []string
}

type stateKind int

const (
	stateDone stateKind = iota
	stateOption
	statePositional
)

type parser struct {
	cmd     *Command
	matches *Matches
	pending *pendingValues
}

func isShortWord(word string) bool {
	return strings.HasPrefix(word, "-") && word != "-" && !strings.HasPrefix(word, "--")
}

func isLongWord(word string) bool {
	return strings.HasPrefix(word, "--") && word != "--"
}

func isNumber(text string) bool {
	seenDot := false
	positionOfE := -1
	for i := 0; i < len(text); i++ {
		switch c := text[i]; {
		case c >= '0' && c <= '9':
		case c == '.' && !seenDot && positionOfE < 0 && i > 0:
			seenDot = true
		case (c == 'e' || c == 'E') && positionOfE < 0 && i > 0:
			positionOfE = i
		default:
			return false
		}
	}
	if positionOfE >= 0 {
		return positionOfE != len(text)-1
	}
	return true
}

func isNegativeNumber(word string) bool {
	rest, ok := strings.CutPrefix(word, "-")
	return ok && isNumber(rest)
}

func (p *parser) byLong(name string) *Arg {
	for _, arg := range p.cmd.Args {
		if arg.Long == name {
			return arg
		}
	}
	return nil
}

func (p *parser) byShort(c rune) *Arg {
	for _, arg := range p.cmd.Args {
		if arg.Short == c {
			return arg
		}
	}
	return nil
}

func (p *parser) byIndex(index int) *Arg {
	for _, arg := range p.cmd.positionals() {
		if arg.index == index {
			return arg
		}
	}
	return nil
}

func (p *parser) possibleSubcommand(word string, validArgFound bool) *Command {
	if p.cmd.ArgsConflictWithSubcommands && validArgFound {
		return nil
	}
	return p.cmd.subcommand(word)
}

func parseCommand(cmd *Command, words []string, path []string) (*Matches, *cliError) {
	p := &parser{cmd: cmd, matches: newMatches(cmd, path)}
	if err := p.parse(words); err != nil {
		return nil, err
	}
	if err := p.resolvePending(); err != nil {
		return nil, err
	}
	if err := p.addDefaults(); err != nil {
		return nil, err
	}
	if err := p.validate(); err != nil {
		return nil, err
	}
	return p.matches, nil
}

func (p *parser) parse(words []string) *cliError {
	var subcommand *Command
	state, stateArg := stateDone, (*Arg)(nil)
	posCounter := 1
	validArgFound := false
	trailing := false
	containsLast := false
	for _, arg := range p.cmd.Args {
		containsLast = containsLast || arg.Last
	}
	positionalCount := len(p.cmd.positionals())
	rest := 0
	for rest < len(words) {
		word := words[rest]
		rest++
		if !trailing {
			if state == stateDone {
				if sub := p.possibleSubcommand(word, validArgFound); sub != nil {
					subcommand = sub
					break
				}
			}
			if word == "--" {
				trailing = true
				continue
			}
			fallThrough := false
			if isLongWord(word) {
				name, value, hasValue := strings.Cut(word[2:], "=")
				arg := p.byLong(name)
				if arg == nil {
					p.resolvePending()
					return p.didYouMeanError(name, words[rest:], trailing)
				}
				validArgFound = true
				switch {
				case arg.takesValue():
					next, err := p.optionValue(identLong, value, hasValue, arg)
					if err != nil {
						return err
					}
					state, stateArg = next, arg
				case hasValue:
					used := []string{}
					for _, id := range p.matches.explicitIDs() {
						if a := p.cmd.find(id); a == nil || !(a.Hide || a.Required) {
							used = append(used, id)
						}
					}
					used = append(used, arg.ID)
					p.resolvePending()
					return richError{body: "unexpected value '" + value + "' for '" + argText(arg) + "' found; no more were expected", usage: usageLine(style{}, p.cmd, used)}.render()
				default:
					if err := p.react(identLong, true, arg, nil); err != nil {
						return err
					}
					state = stateDone
				}
				continue
			} else if isShortWord(word) {
				next, nextArg, fall, err := p.shortCluster(word[1:], state, stateArg, posCounter)
				if err != nil {
					return err
				}
				if fall {
					fallThrough = true
				} else {
					state, stateArg = next, nextArg
					validArgFound = true
					continue
				}
			}
			_ = fallThrough
			if state == stateOption {
				p.pending.values = append(p.pending.values, word)
				if len(p.pending.values) < stateArg.Max {
					state = stateOption
				} else {
					state = stateDone
				}
				continue
			}
		}
		if trailing && containsLast {
			posCounter = positionalCount
		}
		arg := p.byIndex(posCounter)
		if arg == nil {
			p.resolvePending()
			return p.matchArgError(word, validArgFound, trailing)
		}
		if arg.Last && !trailing {
			p.resolvePending()
			return unknownArgumentError(p.cmd, word, "", "", false, helpUsage(p.cmd))
		}
		if p.pending == nil || p.pending.arg != arg || arg.Max <= 1 {
			if err := p.resolvePending(); err != nil {
				return err
			}
		}
		if p.pending == nil || p.pending.arg != arg {
			p.pending = &pendingValues{arg: arg, ident: identIndex}
		}
		p.pending.values = append(p.pending.values, word)
		if !arg.multiple() {
			posCounter++
			state = stateDone
		} else {
			state, stateArg = statePositional, arg
		}
		validArgFound = true
	}
	if subcommand == nil {
		return nil
	}
	if p.cmd.ArgsConflictWithSubcommands && validArgFound {
		return conflictWithError("the subcommand '"+subcommand.Name+"' cannot be used with", p.matchedTexts(), helpUsage(p.cmd))
	}
	child, err := parseCommand(subcommand, words[rest:], append(append([]string{}, p.matches.Path...), subcommand.Name))
	if err != nil {
		return err
	}
	p.matches.sub = child
	return nil
}

func (p *parser) matchedTexts() []string {
	var out []string
	for _, id := range p.matches.order {
		if arg := p.cmd.find(id); arg != nil {
			out = append(out, argText(arg))
		}
	}
	return out
}

func (p *parser) shortCluster(cluster string, state stateKind, stateArg *Arg, posCounter int) (stateKind, *Arg, bool, *cliError) {
	negative := isNumber(cluster)
	if state != stateDone && stateArg.AllowNegative && negative {
		return state, stateArg, true, nil
	}
	if at := p.byIndex(posCounter); at != nil && at.AllowNegative && negative {
		return state, stateArg, true, nil
	}
	runes := []rune(cluster)
	next := stateDone
	for i, c := range runes {
		arg := p.byShort(c)
		if arg == nil {
			p.resolvePending()
			trailingTip := len(p.cmd.positionals()) > 0
			return 0, nil, false, unknownArgumentError(p.cmd, "-"+string(c), "", "", trailingTip, helpUsage(p.cmd))
		}
		if !arg.takesValue() {
			if err := p.react(identShort, true, arg, nil); err != nil {
				return 0, nil, false, err
			}
			next = stateDone
			continue
		}
		value := string(runes[i+1:])
		hasValue := value != ""
		if after, ok := strings.CutPrefix(value, "="); ok {
			value = after
		}
		result, err := p.optionValue(identShort, value, hasValue, arg)
		return result, arg, false, err
	}
	return next, nil, false, nil
}

func (p *parser) optionValue(ident identifier, value string, hasValue bool, arg *Arg) (stateKind, *cliError) {
	if hasValue {
		return stateDone, p.react(ident, true, arg, []string{value})
	}
	if err := p.resolvePending(); err != nil {
		return stateDone, err
	}
	p.pending = &pendingValues{arg: arg, ident: ident}
	return stateOption, nil
}

func (p *parser) resolvePending() *cliError {
	pending := p.pending
	if pending == nil {
		return nil
	}
	p.pending = nil
	return p.react(pending.ident, true, pending.arg, pending.values)
}

func (p *parser) verifyCount(arg *Arg, values []string) *cliError {
	actual := len(values)
	switch {
	case arg.Min > 0 && actual == 0:
		return invalidValueError("", arg.Choices, arg)
	case arg.Min == arg.Max && arg.Min != actual:
		were := " was provided"
		if actual > 1 {
			were = " were provided"
		}
		return richError{body: itoa(arg.Min) + " values required for '" + argText(arg) + "' but " + itoa(actual) + were, usage: helpUsage(p.cmd)}.render()
	case actual < arg.Min:
		were := " was provided"
		if actual > 1 {
			were = " were provided"
		}
		return richError{body: itoa(arg.Min) + " values required by '" + argText(arg) + "'; only " + itoa(actual) + were, usage: helpUsage(p.cmd)}.render()
	case arg.Max < actual:
		return richError{body: "unexpected value '" + values[len(values)-1] + "' for '" + argText(arg) + "' found; no more were expected", usage: helpUsage(p.cmd)}.render()
	}
	return nil
}

func (p *parser) react(ident identifier, commandLine bool, arg *Arg, values []string) *cliError {
	if err := p.resolvePending(); err != nil {
		return err
	}
	if commandLine {
		if err := p.verifyCount(arg, values); err != nil {
			return err
		}
	}
	switch arg.Action {
	case HelpLong:
		return &cliError{text: renderHelp(p.cmd, style{}, true), stdout: true}
	case PrintVersion:
		return &cliError{text: renderVersion(p.cmd), stdout: true}
	case SetTrue:
		if len(values) == 0 {
			values = []string{"true"}
		}
		fallthrough
	case Set:
		if p.matches.remove(arg.ID) {
			return repeatedArgumentError(p.cmd, arg)
		}
	}
	p.matches.start(arg.ID, commandLine)
	for _, value := range values {
		if err := checkValue(arg, value); err != nil {
			return err
		}
		p.matches.values[arg.ID] = append(p.matches.values[arg.ID], value)
	}
	return nil
}

func checkValue(arg *Arg, value string) *cliError {
	if arg.Action == SetTrue {
		return nil
	}
	if len(arg.Choices) > 0 {
		for _, choice := range arg.Choices {
			if choice == value {
				return nil
			}
		}
		return invalidValueError(value, arg.Choices, arg)
	}
	if arg.Validate == nil {
		return nil
	}
	err := arg.Validate(value)
	switch {
	case err == nil:
		return nil
	case errors.Is(err, errEmptyValue):
		return invalidValueError("", nil, arg)
	}
	return valueValidationError(value, arg, err.Error())
}

func (p *parser) addDefaults() *cliError {
	for _, arg := range p.cmd.Args {
		defaults := arg.Defaults
		if arg.Action == SetTrue {
			defaults = []string{"false"}
		}
		if len(defaults) == 0 || p.matches.contains(arg.ID) {
			continue
		}
		if err := p.react(identNone, false, arg, defaults); err != nil {
			return err
		}
	}
	return nil
}

func (p *parser) validate() *cliError {
	hasSub := p.matches.sub != nil
	if !hasSub && p.cmd.ArgRequiredElseHelp && len(p.matches.explicitIDs()) == 0 {
		return &cliError{text: renderHelp(p.cmd, style{}, false)}
	}
	if !hasSub && p.cmd.SubcommandRequired {
		quoted := make([]string, 0)
		for _, name := range p.cmd.subcommandNames() {
			quoted = append(quoted, quoteValue(name))
		}
		return richError{body: "'" + p.cmd.binName + "' requires a subcommand but one was not provided\n  [subcommands: " + strings.Join(quoted, ", ") + "]", usage: helpUsage(p.cmd)}.render()
	}
	if p.cmd.ArgsConflictWithSubcommands && hasSub {
		return nil
	}
	var missing []string
	highest := 0
	for _, id := range requiredIDs(p.cmd) {
		if !p.matches.Present(id) {
			missing = append(missing, id)
			if arg := p.cmd.find(id); !arg.Last {
				highest = max(highest, arg.index)
			}
		}
	}
	for _, pos := range p.cmd.positionals() {
		if !p.matches.Present(pos.ID) && pos.index < highest && !contains(missing, pos.ID) {
			missing = append(missing, pos.ID)
		}
	}
	if len(missing) == 0 {
		return nil
	}
	return p.missingRequired(missing)
}

func contains(list []string, item string) bool {
	for _, existing := range list {
		if existing == item {
			return true
		}
	}
	return false
}

func (p *parser) missingRequired(missing []string) *cliError {
	var opts orderedSet
	positional := map[int]string{}
	top := 0
	for _, id := range append(requiredIDs(p.cmd), missing...) {
		arg := p.cmd.find(id)
		if arg == nil || p.matches.Present(id) {
			continue
		}
		text := argStyled(style{}, arg, true)
		if arg.positional() {
			positional[arg.index] = text
			top = max(top, arg.index)
		} else {
			opts.add(text)
		}
	}
	lines := append([]string{}, opts.items...)
	for index := 0; index <= top; index++ {
		if text, ok := positional[index]; ok {
			lines = append(lines, text)
		}
	}
	body := "the following required arguments were not provided:"
	for _, line := range lines {
		body += "\n  " + line
	}
	var used []string
	for _, id := range p.matches.explicitIDs() {
		if arg := p.cmd.find(id); arg != nil && !arg.Hide {
			used = append(used, id)
		}
	}
	used = append(used, missing...)
	return richError{body: body, usage: usageLine(style{}, p.cmd, used)}.render()
}

func (p *parser) matchArgError(word string, validArgFound, trailing bool) *cliError {
	usage := helpUsage(p.cmd)
	if trailing && p.possibleSubcommand(word, validArgFound) != nil {
		return richError{body: "unexpected argument '" + word + "' found", tips: []string{"subcommand '" + word + "' exists; to use it, remove the '--' before it"}, tipsPresent: true, usage: usage}.render()
	}
	hasPositionals := len(p.cmd.positionals()) > 0
	trailingTip := !trailing && hasPositionals && (isLongWord(word) || isShortWord(word))
	if len(p.cmd.Subcommands) > 0 {
		if p.cmd.ArgsConflictWithSubcommands && validArgFound {
			return conflictWithError("the subcommand '"+word+"' cannot be used with", p.matchedTexts(), usage)
		}
		if candidates := didYouMean(word, p.cmd.subcommandNames()); len(candidates) > 0 {
			e := richError{body: "unrecognized subcommand '" + word + "'", subcommands: candidates, tipsPresent: true, usage: usage}
			if trailingTip {
				e.tips = []string{"to pass '" + word + "' as a value, use '" + p.cmd.binName + " -- " + word + "'"}
			}
			return e.render()
		}
		if !hasPositionals {
			return richError{body: "unrecognized subcommand '" + word + "'", usage: usage}.render()
		}
	}
	return unknownArgumentError(p.cmd, word, "", "", trailingTip, usage)
}

func longNames(cmd *Command) []string {
	var out []string
	for _, arg := range cmd.Args {
		if arg.Long != "" {
			out = append(out, arg.Long)
		}
	}
	return out
}

func (p *parser) didYouMeanError(name string, remaining []string, trailing bool) *cliError {
	suggestion, suggestionSub := "", ""
	if candidates := didYouMean(name, longNames(p.cmd)); len(candidates) > 0 {
		suggestion = candidates[len(candidates)-1]
		if arg := p.byLong(suggestion); arg != nil {
			p.matches.start(arg.ID, true)
		}
	} else {
		best := -1
		for _, sub := range p.cmd.Subcommands {
			candidates := didYouMean(name, longNames(sub))
			if len(candidates) == 0 {
				continue
			}
			score := -1
			for i, word := range remaining {
				if word == sub.Name {
					score = i
					break
				}
			}
			if score < 0 || (best >= 0 && score >= best) {
				continue
			}
			best = score
			suggestion, suggestionSub = candidates[len(candidates)-1], sub.Name
		}
	}
	var used []string
	for _, id := range p.matches.explicitIDs() {
		if arg := p.cmd.find(id); arg != nil && !arg.Hide {
			used = append(used, id)
		}
	}
	lastPositional := false
	for _, arg := range p.cmd.positionals() {
		lastPositional = lastPositional || arg.Last
	}
	trailingTip := (suggestion == "" || lastPositional) && !trailing && len(p.cmd.positionals()) > 0
	if suggestion != "" {
		suggestion = "--" + suggestion
	}
	return unknownArgumentError(p.cmd, "--"+name, suggestion, suggestionSub, trailingTip, usageLine(style{}, p.cmd, used))
}
