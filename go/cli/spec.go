package cli

import (
	"math"
	"slices"
)

type Action int

const (
	Set Action = iota
	Append
	SetTrue
	HelpLong
	PrintVersion
)

const Unbounded = math.MaxInt

type Handler func(m *Matches) int

type Arg struct {
	ID            string
	Long          string
	Short         rune
	Help          string
	ValueName     string
	Action        Action
	Min           int
	Max           int
	Required      bool
	Defaults      []string
	Choices       []string
	Hide          bool
	Last          bool
	Global        bool
	AllowNegative bool
	Validate      func(string) error
	index         int
}

type Command struct {
	Name                        string
	About                       string
	LongAbout                   string
	AfterHelp                   string
	Aliases                     []string
	Hide                        bool
	SubcommandRequired          bool
	ArgRequiredElseHelp         bool
	ArgsConflictWithSubcommands bool
	Args                        []*Arg
	Subcommands                 []*Command
	Run                         Handler
	displayOrder                int
	binName                     string
	version                     string
}

func (a *Arg) positional() bool {
	return a.Long == "" && a.Short == 0
}

func (a *Arg) takesValue() bool {
	return a.Action == Set || a.Action == Append
}

func (a *Arg) multiple() bool {
	return a.Action == Append || a.Max > 1
}

func (c *Command) find(id string) *Arg {
	for _, arg := range c.Args {
		if arg.ID == id {
			return arg
		}
	}
	return nil
}

func (c *Command) positionals() []*Arg {
	var out []*Arg
	for _, arg := range c.Args {
		if arg.positional() {
			out = append(out, arg)
		}
	}
	return out
}

func (c *Command) options() []*Arg {
	var out []*Arg
	for _, arg := range c.Args {
		if !arg.positional() {
			out = append(out, arg)
		}
	}
	return out
}

func (c *Command) subcommand(name string) *Command {
	for _, sub := range c.Subcommands {
		if sub.Name == name {
			return sub
		}
		for _, alias := range sub.Aliases {
			if alias == name {
				return sub
			}
		}
	}
	return nil
}

func (c *Command) visibleSubcommands() []*Command {
	var out []*Command
	for _, sub := range c.Subcommands {
		if !sub.Hide {
			out = append(out, sub)
		}
	}
	return out
}

func (c *Command) subcommandNames() []string {
	var out []string
	for _, sub := range c.Subcommands {
		out = append(out, sub.Name)
		out = append(out, sub.Aliases...)
	}
	return out
}

func (c *Command) numberSubcommands() {
	for i, sub := range c.Subcommands {
		if sub.displayOrder == 0 {
			sub.displayOrder = i + 1
		}
	}
}

func (c *Command) appendSubcommand(sub *Command) {
	sub.displayOrder = len(c.Subcommands) + 1
	c.Subcommands = append(c.Subcommands, sub)
}

func (c *Command) moveToEnd(sub *Command) {
	c.Subcommands = append(slices.DeleteFunc(c.Subcommands, func(other *Command) bool { return other == sub }), sub)
}

func (c *Command) helpSubcommands() []*Command {
	c.numberSubcommands()
	subs := c.visibleSubcommands()
	slices.SortStableFunc(subs, func(a, b *Command) int { return a.displayOrder - b.displayOrder })
	return subs
}
