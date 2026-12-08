package cli

func defaultCommand() *Command {
	return &Command{
		Name:                        "vibest",
		About:                       "In a project directory, open its entry session in this terminal. --new starts a new conversation",
		AfterHelp:                   "PATHS\n  Home      ~/.vibest (override with VIBEST_HOME)\n  Config    ~/.vibest/vibest.json\n  Logs      ~/.vibest/vibestd.log\n\nFOR AI AGENTS\n  Skills matching this vibest ship inside it. SKIP if the relevant vibest skill is already in your context.\n  Otherwise read a skill instead of guessing flags:\n  vibest skill ls                    List built-in skills\n  vibest skill get core              Core workflow guide (routes to delegate, pipeline, mcp)\n  vibest skill get <name>            Load a skill",
		ArgsConflictWithSubcommands: true,
		Args: []*Arg{
			{ID: "fresh", Long: "new", Help: "Start a new conversation instead of reopening the current one", Action: SetTrue},
			{ID: "harness", Long: "harness", Help: "The harness for the entry session. Leave it out to keep the current one. On a project's first start, leave it out to use Claude when Claude can start", ValueName: "HARNESS"},
			{ID: "provider", Long: "provider", Help: "The provider for --model. Used only when you pass it; leaving it out does not keep the previous one", ValueName: "PROVIDER"},
			{ID: "model", Long: "model", Help: "The model for the entry session. Used only when you pass it. Leaving it out, including with --new, does not keep the previous model", ValueName: "MODEL"},
			{ID: "agent", Long: "agent", Help: "The agent definition a new entry conversation runs as (see vibest agent ls). Leave it out for the default. A conversation keeps the agent it started with: naming another needs --new", ValueName: "AGENT"},
			{ID: "session", Long: "session", Help: "The runtime's session to use, instead of the one this terminal is in. Bare vibest refuses it inside a runtime's terminal", ValueName: "SESSION"},
			{ID: "detach", Long: "detach", Short: 'd', Help: "Open the entry session in a new background pane without attaching to it", Action: SetTrue},
			{ID: "runtime", Long: "runtime", Help: "The terminal runtime the entry session runs in. Overrides what this terminal's environment detects; required when none is detected", ValueName: "RUNTIME"},
		},
		Run: defaultEntry,
	}
}

func defaultEntry(m *Matches) int {
	return notPorted(m)
}
