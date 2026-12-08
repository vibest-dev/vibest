package cli

import (
	"errors"
	"math"
	"strconv"
	"strings"
)

var groups = map[string][2]string{
	"issue":     {"The project's numbered issues", "The project's issues: numbered work items (I-1, I-2, …) with a status, the sessions working on them and their artifacts. Prints JSON"},
	"attention": {"The user's queue of decisions, reviews and blockers", "The user's attention queue: decisions, reviews and blockers that need a person. An agent has one open item at a time; opening another updates it. Prints JSON"},
}

const maxSafeInteger = 9007199254740991.0

func digits(text string, allowEmpty bool) bool {
	if !allowEmpty && text == "" {
		return false
	}
	for i := 0; i < len(text); i++ {
		if text[i] < '0' || text[i] > '9' {
			return false
		}
	}
	return true
}

func decimal(text string, trailingDot bool) bool {
	unsigned := text
	if strings.HasPrefix(text, "+") || strings.HasPrefix(text, "-") {
		unsigned = text[1:]
	}
	mantissa, exponent, hasExponent := unsigned, "", false
	if i := strings.IndexAny(unsigned, "eE"); i >= 0 {
		mantissa, exponent, hasExponent = unsigned[:i], unsigned[i+1:], true
	}
	mantissaOK := false
	if whole, fraction, ok := strings.Cut(mantissa, "."); ok {
		mantissaOK = digits(whole, true) && digits(fraction, trailingDot) && !(whole == "" && fraction == "")
	} else {
		mantissaOK = digits(mantissa, false)
	}
	if !mantissaOK {
		return false
	}
	if !hasExponent {
		return true
	}
	if strings.HasPrefix(exponent, "+") || strings.HasPrefix(exponent, "-") {
		exponent = exponent[1:]
	}
	return digits(exponent, false)
}

func integer(text string) (int64, error) {
	notNumber := errors.New("Expected a string representing a finite number")
	if !decimal(text, false) {
		return 0, notNumber
	}
	number, err := strconv.ParseFloat(text, 64)
	if err != nil && !errors.Is(err, strconv.ErrRange) {
		return 0, notNumber
	}
	if math.IsInf(number, 0) || math.IsNaN(number) || number != math.Trunc(number) || math.Abs(number) > maxSafeInteger {
		return 0, errors.New("Expected an integer")
	}
	return int64(number), nil
}

func integerValue(text string) error {
	_, err := integer(text)
	return err
}

func nonEmpty(text string) error {
	if text == "" {
		return errEmptyValue
	}
	return nil
}

func (m *Matches) Int(id string) (int64, bool) {
	value, ok := m.Value(id)
	if !ok {
		return 0, false
	}
	number, err := integer(value)
	return number, err == nil
}

func findEndpoint(path []string) *Endpoint {
	for i := range Endpoints {
		if strings.Join(Endpoints[i].Command, " ") == strings.Join(path, " ") {
			return &Endpoints[i]
		}
	}
	return nil
}

func endpointArg(param Param) *Arg {
	arg := &Arg{ID: param.Field, Help: param.Help, Required: param.Required}
	if param.Index >= 0 {
		arg.ValueName = param.Name
		arg.index = param.Index + 1
	} else {
		arg.Long = param.Name
		arg.Short = param.Short
	}
	switch {
	case param.Kind == KindBool:
		arg.Action = SetTrue
	case param.List && param.Index >= 0:
		arg.Action, arg.Min, arg.Max = Append, 1, Unbounded
	case param.List:
		arg.Action = Append
	}
	switch {
	case param.Kind == KindInt:
		arg.Validate, arg.AllowNegative, arg.ValueName = integerValue, true, "integer"
	case len(param.Choices) > 0:
		arg.Choices = param.Choices
	case param.NonEmpty:
		arg.Validate = nonEmpty
	}
	return arg
}

func endpointCommand(endpoint *Endpoint) *Command {
	cmd := &Command{
		Name:      endpoint.Command[len(endpoint.Command)-1],
		About:     endpoint.Brief,
		LongAbout: endpoint.About,
		Aliases:   endpoint.Aliases,
		Run: func(m *Matches) int {
			return endpointRun(endpoint, m)
		},
	}
	for _, param := range endpoint.Params {
		cmd.Args = append(cmd.Args, endpointArg(param))
	}
	return cmd
}

func graft(parent *Command, path []string, leaf *Command) {
	parent.numberSubcommands()
	if len(path) == 0 {
		parent.appendSubcommand(leaf)
		return
	}
	if sub := parent.subcommand(path[0]); sub != nil {
		parent.moveToEnd(sub)
		graft(sub, path[1:], leaf)
		return
	}
	about := groups[path[0]]
	group := &Command{Name: path[0], About: about[0], LongAbout: about[1], SubcommandRequired: true, ArgRequiredElseHelp: true}
	parent.appendSubcommand(group)
	graft(group, path[1:], leaf)
}

func endpointRun(endpoint *Endpoint, m *Matches) int {
	return notPorted(m)
}
