package cli

import (
	"strconv"
	"strings"
)

type cliError struct {
	text   string
	stdout bool
}

type richError struct {
	body           string
	subcommands    []string
	argument       string
	value          string
	tips           []string
	tipsPresent    bool
	usage          string
	formattedUsage bool
}

func (e richError) render() *cliError {
	var out strings.Builder
	out.WriteString("error: " + e.body)
	suggested := false
	suggest := func(context string, possibles []string) {
		out.WriteString("\n")
		if !suggested {
			out.WriteString("\n")
			suggested = true
		}
		out.WriteString("  tip:")
		if len(possibles) == 1 {
			out.WriteString(" a similar " + context + " exists: ")
		} else {
			out.WriteString(" some similar " + context + "s exist: ")
		}
		for i, possible := range possibles {
			if i != 0 {
				out.WriteString(", ")
			}
			out.WriteString("'" + possible + "'")
		}
	}
	if e.subcommands != nil {
		suggest("subcommand", e.subcommands)
	}
	if e.argument != "" {
		suggest("argument", []string{e.argument})
	}
	if e.value != "" {
		suggest("value", []string{e.value})
	}
	if e.tipsPresent {
		if !suggested {
			out.WriteString("\n")
		}
		for _, tip := range e.tips {
			out.WriteString("\n  tip: " + tip)
		}
	}
	if e.usage != "" {
		out.WriteString("\n\n" + e.usage)
	}
	out.WriteString("\n\nFor more information, try '--help'.\n")
	return &cliError{text: out.String()}
}

func quoteValue(value string) string {
	if value == "" || strings.ContainsFunc(value, isWhitespace) {
		return strconv.Quote(value)
	}
	return value
}

func helpUsage(cmd *Command) string {
	return usageLine(style{}, cmd, nil)
}

func invalidValueError(value string, choices []string, arg *Arg) *cliError {
	body := "invalid value '" + value + "' for '" + argText(arg) + "'"
	if value == "" {
		body = "a value is required for '" + argText(arg) + "' but none was supplied"
	}
	if len(choices) > 0 {
		quoted := make([]string, len(choices))
		for i, choice := range choices {
			quoted[i] = quoteValue(choice)
		}
		body += "\n  [possible values: " + strings.Join(quoted, ", ") + "]"
	}
	e := richError{body: body}
	if candidates := didYouMean(value, choices); len(candidates) > 0 {
		e.value = candidates[len(candidates)-1]
	}
	return e.render()
}

func valueValidationError(value string, arg *Arg, reason string) *cliError {
	return richError{body: "invalid value '" + value + "' for '" + argText(arg) + "': " + reason}.render()
}

func unknownArgumentError(cmd *Command, word string, suggestion string, suggestionSub string, trailing bool, usage string) *cliError {
	e := richError{body: "unexpected argument '" + word + "' found", usage: usage}
	if trailing {
		e.tips = append(e.tips, "to pass '"+word+"' as a value, use '-- "+word+"'")
	}
	switch {
	case suggestion != "" && suggestionSub != "":
		e.tips = append(e.tips, "'"+suggestionSub+" "+suggestion+"' exists")
	case suggestion != "":
		e.argument = suggestion
	}
	e.tipsPresent = len(e.tips) > 0
	return e.render()
}

func conflictWithError(subject string, others []string, usage string) *cliError {
	body := subject
	switch len(others) {
	case 0:
		body += " one or more of the other specified arguments"
	case 1:
		body += " '" + others[0] + "'"
	default:
		body += ":"
		for _, other := range others {
			body += "\n  " + other
		}
	}
	return richError{body: body, usage: usage}.render()
}

func repeatedArgumentError(cmd *Command, arg *Arg) *cliError {
	return richError{body: "the argument '" + argText(arg) + "' cannot be used multiple times", usage: helpUsage(cmd)}.render()
}

func shapeFailure(cmd *Command, message string) *cliError {
	return &cliError{text: "error: " + message + "\n\n" + helpUsage(cmd) + "\n\nFor more information, try '--help'.\n"}
}
