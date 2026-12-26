package cli

import (
	"math"
	"slices"

	"github.com/vibest-dev/vibest/go/api"
)

type Action int

const (
	Set Action = iota
	Append
	SetTrue
)

const Unbounded = math.MaxInt

type Handler func(m *Matches) int

type Arg struct {
	ID           string
	Long         string
	Short        rune
	Help         string
	ValueName    string
	Action       Action
	Min          int
	Max          int
	Required     bool
	Defaults     []string
	Choices      []string
	Hide         bool
	Last         bool
	Validate     func(string) error
	Conflicts    []string
	Environments func(api.EnvironmentListResponse) []namedEnvironment
	index        int
}

type Command struct {
	Name        string
	About       string
	LongAbout   string
	AfterHelp   string
	Aliases     []string
	Hide        bool
	Group       string
	Args        []*Arg
	Subcommands []*Command
	Check       func() error
	Run         Handler
	Returns     []string
	Repeat      bool
	Prints      string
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

func (c *Command) arg(id string) *Arg {
	for _, arg := range c.Args {
		if arg.ID == id {
			return arg
		}
	}
	panic("no argument " + id + " in vibest " + c.Name)
}

func (c *Command) positionals() []*Arg {
	var out []*Arg
	for _, arg := range c.Args {
		if arg.positional() {
			out = append(out, arg)
		}
	}
	slices.SortStableFunc(out, func(a, b *Arg) int { return a.index - b.index })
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
	}
	return nil
}
