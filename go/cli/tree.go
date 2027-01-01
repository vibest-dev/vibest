package cli

func harnessCommand() *Command {
	return &Command{
		Name:      "harness",
		About:     "Harnesses: list, models, setup and upgrade",
		LongAbout: "The harnesses vibest runs",
		Subcommands: []*Command{
			{
				Name:  "ls",
				About: "Each harness with whether it can start (and why not) and how its model listing stands. Answers at once and never waits on model listing; vibest harness models <harness> lists the models. --environment lists the harnesses in another environment",
				Args: []*Arg{
					environmentFlag(),
				},
				Run:     harnessLs,
				Returns: []string{"harness.list"},
			},
			{
				Name:  "models",
				About: "The models a harness accepts, as the harness reports them. It fails with HarnessListingFailed and the reason when the harness's listing failed, or HarnessUnavailable when it cannot start. Lists are kept for 5 minutes (30 seconds after a failure) and listed again in the background when older; a harness's first listing after vibestd starts can take up to 15 seconds. Start a session on one with vibest run --harness <harness> --model <modelId>, adding --provider <provider> when the model names one. --environment lists a harness's models in another environment, for vibest run --environment",
				Args: []*Arg{
					{ID: "harness", Help: "The harness, as vibest harness ls names it", ValueName: "harness", Required: true},
					{ID: "provider", Long: "provider", Help: "Only this provider's models. A harness with no provider option refuses it", ValueName: "provider"},
					environmentFlag(),
				},
				Run:     harnessModels,
				Returns: []string{"harness.models"},
			},
			{
				Name:  "setup",
				About: "Set up a harness that needs a change outside vibest before vibest can start it (agy: register vibest's plugin in ~/.gemini/config/plugins.json). Shows the file and the exact change and asks before writing; a harness you decline stays unavailable. Leave the harness out to check every installed one",
				Args: []*Arg{
					{ID: "harness", Help: "Only this harness", ValueName: "harness"},
				},
				Run:    harnessSetup,
				Prints: "plain text: the change each harness needs, asked in this terminal",
			},
			{
				Name:      "upgrade",
				About:     "Upgrade a harness the way it was installed",
				LongAbout: "Upgrade a harness with the tool that installed it: npm, pnpm, bun, Homebrew or mise, found from the path of the file vibestd runs, or the harness's own updater (claude update, grok update, agy update, opencode upgrade) when the harness is where its own installer puts it. When vibest cannot tell, it runs nothing and prints the command to run. Prints the version before and after. Sessions already running keep the old version until they end. Leave the harness out to upgrade every installed one. Exits 1 when any harness was not upgraded",
				Args: []*Arg{
					{ID: "harness", Help: "Only this harness, as vibest harness ls names it", ValueName: "harness"},
					{ID: "json", Long: "json", Help: "Print one JSON object instead of text; the installer's own output goes to stderr", Action: SetTrue},
				},
				Run:     harnessUpgrade,
				Returns: []string{"HarnessUpgrade"},
				Prints:  "plain text without --json: each harness's version and path, the command it runs, the installer's own output and the result, then the verdict alone on the last line when no harness is named",
			},
		},
	}
}

func agentCommand() *Command {
	return &Command{
		Name:      "agent",
		About:     "The agent definitions sessions run as",
		LongAbout: "The agent definitions sessions run as: the builtin ones, one per file in ~/.vibest/agents (<id>.md) and those plugins add",
		Subcommands: []*Command{
			{
				Name:  "ls",
				About: "Each agent definition with its description, the plugin that added it and the harness, provider and model it starts on when a run names none; invalid lists each definition file that failed to load and why",
				Args: []*Arg{
					environmentFlag(),
				},
				Run:     agentLs,
				Returns: []string{"agent.list"},
			},
		},
	}
}

func automationCommand() *Command {
	return &Command{
		Name:      "automation",
		About:     "Scheduled and MCP event automations",
		LongAbout: "Manage scheduled and MCP event automations",
		Subcommands: []*Command{
			{
				Name:  "create",
				About: "Create a scheduled (at/every/cron) or MCP event automation",
				Args: []*Arg{
					{ID: "name", Help: "Short label for this automation", ValueName: "name", Required: true},
					{ID: "at", Long: "at", Help: "Run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\"", ValueName: "at", Conflicts: []string{"every", "cron"}},
					{ID: "every", Long: "every", Help: "Run periodically on a duration such as \"30 seconds\" or \"5 minutes\"", ValueName: "every", Conflicts: []string{"cron"}},
					{ID: "cron", Long: "cron", Help: "Run on a cron schedule such as \"0 9 * * 1-5\"", ValueName: "cron"},
					{ID: "event_server", Long: "event-server", Help: "MCP server name for a SEP-3415 push event trigger", ValueName: "event-server"},
					{ID: "event", Long: "event", Help: "MCP event name for a SEP-3415 push event trigger", ValueName: "event"},
					{ID: "event_args", Long: "event-args", Help: "JSON object of arguments for an MCP event subscription", ValueName: "event-args"},
					{ID: "time_zone", Long: "time-zone", Help: "IANA time zone", ValueName: "time-zone"},
					{ID: "expires", Long: "expires", Help: "Expiration time (ISO, zoned wall-clock, or \"in 8 hours\")", ValueName: "expires"},
					{ID: "agent", Long: "agent", Help: "Each run wakes a session of this agent that belongs to this automation; --session says whether every run gets the same one or a new one", ValueName: "agent"},
					{ID: "session", Long: "session", Help: "Who each run wakes: ses_… is a session of the project. With --agent, same (the default) starts one session at the first run and wakes it again at every later run, with all it remembers; new starts a new session at every run, which knows nothing of the earlier ones. Without --agent and --session, the session that creates the automation", ValueName: "session"},
					{ID: "code_file", Long: "code-file", Help: "Name of a file in your codemode folder whose CodeMode JavaScript decides each run with 0 LLM tokens; vibestd reads it now and keeps the code", ValueName: "file name"},
					{ID: "code_args", Long: "code-args", Help: "JSON value the code reads as input.args", ValueName: "json"},
					{ID: "prompt", Help: "The prompt each run sends, after --, as vibest send and vibest run take it; - reads stdin", ValueName: "prompt"},
				},
				Run:     automationCreate,
				Returns: []string{"automation.create"},
			},
			{
				Name:  "update",
				About: "Change an automation in place: its trigger, code file and code arguments or prompt, or target; only the given fields change. New code is checked like create, and once it passes the failure count is cleared and a paused automation resumes",
				Args: []*Arg{
					{ID: "id", Help: "Automation id (aut_...)", ValueName: "id", Required: true, Validate: nonEmpty},
					{ID: "at", Long: "at", Help: "New trigger: run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\"", ValueName: "at", Conflicts: []string{"every", "cron"}},
					{ID: "every", Long: "every", Help: "New trigger: run periodically on a duration such as \"5 minutes\"", ValueName: "every", Conflicts: []string{"cron"}},
					{ID: "cron", Long: "cron", Help: "New trigger: run on a cron schedule such as \"0 9 * * 1-5\"", ValueName: "cron"},
					{ID: "time_zone", Long: "time-zone", Help: "IANA time zone of the new trigger", ValueName: "time-zone"},
					{ID: "agent", Long: "agent", Help: "New target: each run wakes a session of this agent that belongs to this automation; --session says whether every run gets the same one or a new one", ValueName: "agent"},
					{ID: "session", Long: "session", Help: "New target: ses_… is a session of the project. With --agent, same (the default) starts one session at the first run and wakes it again at every later run, with all it remembers; new starts a new session at every run, which knows nothing of the earlier ones", ValueName: "session"},
					{ID: "code_file", Long: "code-file", Help: "Name of a file in your codemode folder with the new code of a code automation", ValueName: "file name"},
					{ID: "code_args", Long: "code-args", Help: "New JSON value the code reads as input.args", ValueName: "json"},
					{ID: "prompt", Help: "The new prompt of a prompt automation, after --; - reads stdin", ValueName: "prompt"},
				},
				Run:     automationUpdate,
				Returns: []string{"automation.update"},
			},
		},
	}
}

func completionCommand() *Command {
	return &Command{
		Name:      "completion",
		About:     "Print a shell completion script",
		LongAbout: "Print the completion script for bash, zsh or fish to stdout. Hidden commands are left out. Install it once: vibest completion zsh > ~/.zfunc/_vibest (with ~/.zfunc in fpath before compinit), vibest completion bash > ~/.local/share/bash-completion/completions/vibest, or vibest completion fish > ~/.config/fish/completions/vibest.fish",
		Args: []*Arg{
			{ID: "shell", Help: "The shell to complete in", ValueName: "shell", Required: true, Choices: []string{"bash", "zsh", "fish"}},
		},
		Run:    completionRun,
		Prints: "plain text: the completion script for that shell",
	}
}
