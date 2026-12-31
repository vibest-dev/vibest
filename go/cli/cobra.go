package cli

import (
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"github.com/spf13/cobra"
)

func Run(args []string) int {
	code := 0
	root := toCobra(rootCommand(), nil, &code)
	root.Version = Version
	root.SetVersionTemplate("vibest v{{.Version}}\n")
	root.CompletionOptions.DisableDefaultCmd = true
	root.SetErr(plainWriter{os.Stderr})
	root.SetArgs(args)
	outputLast(root)
	if err := root.Execute(); err != nil {
		return 2
	}
	return code
}

func groupCommands(root *cobra.Command) {
	for _, group := range commandGroups {
		root.AddGroup(&cobra.Group{ID: group.title, Title: group.title})
	}
	root.SetHelpCommandGroupID(commandGroups[len(commandGroups)-1].title)
	root.SetUsageTemplate(strings.ReplaceAll(root.UsageTemplate(), ` (or .IsAvailableCommand (eq .Name "help"))`, ` .IsAvailableCommand`))
}

func commandOf(m *Matches) *cobra.Command {
	if m == nil || m.root == nil {
		return nil
	}
	cmd := m.root
	for _, name := range m.Path {
		found := false
		for _, child := range cmd.Commands() {
			if child.Name() == name || slices.Contains(child.Aliases, name) {
				cmd = child
				found = true
				break
			}
		}
		if !found {
			return nil
		}
	}
	return cmd
}

func invalidInput(m *Matches, message string) int {
	return localUsage(m, "InvalidInput: "+message)
}

func localUsage(m *Matches, line string) int {
	if cmd := commandOf(m); cmd != nil {
		if text := strings.TrimRight(cmd.UsageString(), "\n"); text != "" {
			line += "\n" + text
		}
	}
	return usageFailure(line)
}

type plainWriter struct{ out io.Writer }

func (w plainWriter) Write(p []byte) (int, error) {
	var out strings.Builder
	for _, r := range string(p) {
		if r != '\n' && r != '\t' && unicode.IsControl(r) {
			out.WriteString(strconv.QuoteRune(r)[1 : len(strconv.QuoteRune(r))-1])
			continue
		}
		out.WriteRune(r)
	}
	_, err := io.WriteString(w.out, out.String())
	return len(p), err
}

type argValue struct {
	values []string
	name   string
	many   bool
}

func (v *argValue) String() string {
	if len(v.values) == 0 {
		return ""
	}
	return v.values[len(v.values)-1]
}

func (v *argValue) Set(value string) error {
	if v.many {
		v.values = append(v.values, value)
	} else {
		v.values = []string{value}
	}
	return nil
}

func (v *argValue) Type() string {
	return v.name
}

func valueName(arg *Arg) string {
	if arg.ValueName == "" {
		return "string"
	}
	return arg.ValueName
}

func usageName(arg *Arg) string {
	name := arg.ValueName
	if name == "" {
		name = strings.ReplaceAll(arg.ID, "_", "-")
	}
	if arg.multiple() {
		name += "..."
	}
	if arg.Required {
		return "<" + name + ">"
	}
	return "[" + name + "]"
}

func describeArg(arg *Arg) string {
	text := arg.Help
	if len(arg.Choices) > 0 {
		text += " (one of: " + strings.Join(arg.Choices, ", ") + ")"
	}
	if len(arg.Defaults) > 0 {
		text += " (default: " + strings.Join(arg.Defaults, ", ") + ")"
	}
	return text
}

func longText(spec *Command) string {
	text := spec.LongAbout
	if text == "" {
		text = spec.About
	}
	if positionals := spec.positionals(); len(positionals) > 0 {
		text += "\n\nArguments:"
		for _, arg := range positionals {
			text += "\n  " + usageName(arg) + "  " + describeArg(arg)
		}
	}
	if spec.AfterHelp != "" {
		text += "\n\n" + spec.AfterHelp
	}
	return text
}

func useLine(spec *Command) string {
	parts := []string{spec.Name}
	for _, arg := range spec.positionals() {
		if arg.Last {
			parts = append(parts, "--")
		}
		parts = append(parts, usageName(arg))
	}
	return strings.Join(parts, " ")
}

func addFlag(c *cobra.Command, arg *Arg) {
	short := ""
	if arg.Short != 0 {
		short = string(arg.Short)
	}
	flags := c.Flags()
	help := describeArg(arg)
	if arg.Action == SetTrue {
		flags.BoolP(arg.Long, short, false, help)
	} else {
		flags.VarP(&argValue{name: valueName(arg), many: arg.Action == Append}, arg.Long, short, help)
	}
	if arg.Required {
		_ = c.MarkFlagRequired(arg.Long)
	}
	if arg.Hide {
		_ = flags.MarkHidden(arg.Long)
	}
	if len(arg.Choices) > 0 {
		_ = c.RegisterFlagCompletionFunc(arg.Long, cobra.FixedCompletions(arg.Choices, cobra.ShellCompDirectiveNoFileComp))
	}
}

const outputAnnotation = "output"

// outputLast prints a command's output types after cobra's own help page, so
// that the usage and flags are not pushed down by a long type.
func outputLast(root *cobra.Command) {
	page := root.HelpFunc()
	root.SetHelpFunc(func(c *cobra.Command, args []string) {
		page(c, args)
		if output := c.Annotations[outputAnnotation]; output != "" {
			fmt.Fprintf(c.OutOrStdout(), "\n%s\n", output)
		}
	})
}

func toCobra(spec *Command, path []string, code *int) *cobra.Command {
	c := &cobra.Command{
		Use:               useLine(spec),
		Short:             spec.About,
		Long:              longText(spec),
		Aliases:           spec.Aliases,
		Hidden:            spec.Hide,
		GroupID:           spec.Group,
		DisableAutoGenTag: true,
		Annotations:       map[string]string{outputAnnotation: outputHelp(spec)},
	}
	for _, arg := range spec.options() {
		addFlag(c, arg)
	}
	for _, sub := range spec.Subcommands {
		c.AddCommand(toCobra(sub, append(slices.Clip(path), sub.Name), code))
	}
	if path == nil {
		groupCommands(c)
	}
	positionals := spec.positionals()
	if len(positionals) > 0 && len(positionals[0].Choices) > 0 {
		c.ValidArgs = positionals[0].Choices
	}
	if spec.Run == nil {
		c.Args = cobra.NoArgs
		c.RunE = func(c *cobra.Command, _ []string) error {
			return fmt.Errorf("%s needs a subcommand; see %s --help", c.CommandPath(), c.CommandPath())
		}
		return c
	}
	switch {
	case path == nil:
	case len(positionals) > 0:
		c.Args = func(c *cobra.Command, words []string) error {
			_, err := positionalValues(positionals, words, c.ArgsLenAtDash())
			return err
		}
	default:
		c.Args = cobra.NoArgs
	}
	c.RunE = func(c *cobra.Command, words []string) error {
		m, err := matchesFrom(spec, path, c, words)
		if err != nil {
			return err
		}
		m.root = c.Root()
		if spec.Check != nil {
			if err := spec.Check(); err != nil {
				*code = exitWith(err)
				return nil
			}
		}
		if err := resolveEnvironments(TerminalUI{}, m); err != nil {
			*code = exitWith(err)
			return nil
		}
		*code = spec.Run(m)
		return nil
	}
	return c
}

func positionalValues(positionals []*Arg, words []string, dash int) (map[*Arg][]string, error) {
	before, after := words, []string(nil)
	var last *Arg
	for _, arg := range positionals {
		if arg.Last {
			last = arg
		}
	}
	if last != nil && dash >= 0 {
		before, after = words[:dash], words[dash:]
	}
	values := map[*Arg][]string{}
	rest := before
	for _, arg := range positionals {
		if arg == last {
			continue
		}
		take := min(len(rest), max(arg.Max, 1))
		if !arg.multiple() {
			take = min(len(rest), 1)
		}
		values[arg] = rest[:take]
		rest = rest[take:]
	}
	if len(rest) > 0 {
		return nil, fmt.Errorf("unexpected argument %q", rest[0])
	}
	if last != nil {
		values[last] = after
	}
	for _, arg := range positionals {
		got := len(values[arg])
		if arg.Required && got < max(arg.Min, 1) {
			return nil, fmt.Errorf("missing %s", usageName(arg))
		}
		if got > 0 && got < arg.Min {
			return nil, fmt.Errorf("%s needs at least %d values", usageName(arg), arg.Min)
		}
		if arg.Max > 0 && got > arg.Max {
			return nil, fmt.Errorf("unexpected argument %q", values[arg][arg.Max])
		}
	}
	return values, nil
}

func checkValue(arg *Arg, value string) error {
	name := usageName(arg)
	if arg.Long != "" {
		name = "--" + arg.Long
	}
	if len(arg.Choices) > 0 && !slices.Contains(arg.Choices, value) {
		return fmt.Errorf("invalid value %q for %s: one of %s", value, name, strings.Join(arg.Choices, ", "))
	}
	if arg.Validate != nil {
		if err := arg.Validate(value); err != nil {
			return fmt.Errorf("invalid value %q for %s: %w", value, name, err)
		}
	}
	return nil
}

func matchesFrom(spec *Command, path []string, c *cobra.Command, words []string) (*Matches, error) {
	m := &Matches{Command: spec, Path: path, values: map[string][]string{}}
	given := map[string]bool{}
	positionals, err := positionalValues(spec.positionals(), words, c.ArgsLenAtDash())
	if err != nil {
		return nil, err
	}
	for _, arg := range spec.Args {
		var values []string
		explicit := false
		if arg.positional() {
			values = positionals[arg]
			explicit = len(values) > 0
		} else {
			flag := c.Flags().Lookup(arg.Long)
			explicit = flag.Changed
			values = []string{flag.Value.String()}
			if value, ok := flag.Value.(*argValue); ok {
				values = value.values
			}
			if !explicit {
				values = nil
			}
		}
		given[arg.ID] = explicit && (arg.Action != SetTrue || values[0] == "true")
		if !explicit && len(arg.Defaults) > 0 {
			values = arg.Defaults
		}
		for _, value := range values {
			if err := checkValue(arg, value); err != nil {
				return nil, err
			}
		}
		if values != nil {
			m.values[arg.ID] = values
		}
	}
	return m, checkConflicts(spec, given)
}

func checkConflicts(spec *Command, given map[string]bool) error {
	for _, arg := range spec.Args {
		for _, other := range arg.Conflicts {
			if given[arg.ID] && given[other] {
				return fmt.Errorf("%s cannot be used with %s", argName(arg), argName(spec.arg(other)))
			}
		}
	}
	return nil
}

func argName(arg *Arg) string {
	if arg.Long != "" {
		return "--" + arg.Long
	}
	return usageName(arg)
}

func completionRun(m *Matches) int {
	shell, _ := m.Value("shell")
	var err error
	switch shell {
	case "bash":
		err = m.root.GenBashCompletionV2(os.Stdout, true)
	case "zsh":
		err = m.root.GenZshCompletion(os.Stdout)
	default:
		err = m.root.GenFishCompletion(os.Stdout, true)
	}
	if err != nil {
		return exitWith(err)
	}
	return 0
}

var errEmptyValue = errors.New("empty value")
