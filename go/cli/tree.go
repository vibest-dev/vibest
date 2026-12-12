package cli

func harnessCommand() *Command {
	return &Command{
		Name:      "harness",
		About:     "Harnesses: list, models and setup",
		LongAbout: "The harnesses vibest runs",
		Subcommands: []*Command{
			{
				Name:  "ls",
				About: "Each harness as JSON: id, binary, version, status (type available, or missing, outdated, setup or plugin with the message saying why it cannot start) and listing (type pending, listed with listedAt, or failed with listedAt and the message). Answers at once and never waits on model listing; vibest harness models lists the models. --machine lists another machine's. This is the whole machine",
				Args: []*Arg{
					{ID: "machine", Long: "machine", Help: "List another machine's harnesses. Asked each time", ValueName: "machine", Validate: nonEmpty},
				},
				Run:     harnessLs,
				Returns: []string{"harness.list"}, Spills: true,
			},
			{
				Name:  "models",
				About: "The models a harness accepts, as the harness reports them: id, name, default and provider when it has one. With a harness it prints that harness's list, or fails with HarnessListingFailed and the reason when its listing failed, or HarnessUnavailable when it cannot start. Without one it asks every available harness at once and prints one entry per harness: harness and data, or harness and error. Lists are kept for 5 minutes (30 seconds after a failure) and listed again in the background when older; a harness's first listing after vibestd starts can take up to 15 seconds. Start a session with an entry's harness, provider and model id",
				Args: []*Arg{
					{ID: "harness", Help: "Only this harness", ValueName: "harness"},
					{ID: "provider", Long: "provider", Help: "Only this provider's models. A harness with no provider option refuses it", ValueName: "provider"},
				},
				Run:     harnessModels,
				Returns: []string{"harness.models", "AllHarnessModels"},
			},
			{
				Name:  "setup",
				About: "Set up a harness that needs a change outside vibest before vibest can start it (agy: register vibest's plugin in ~/.gemini/config/plugins.json). Shows the file and the exact change and asks before writing; a harness you decline stays unavailable. Leave the harness out to check every installed one. Only the user runs this",
				Args: []*Arg{
					{ID: "harness", Help: "Only this harness", ValueName: "harness"},
				},
				Run:    harnessSetup,
				Prints: "plain text: the change each harness needs, asked in this terminal",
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
					{ID: "machine", Long: "machine", Help: "Ask another machine, whose own definitions its sessions run as", ValueName: "machine", Validate: nonEmpty},
				},
				Run:     agentLs,
				Returns: []string{"agent.list"}, Spills: true,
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
					{ID: "at", Long: "at", Help: "Run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\"", ValueName: "at"},
					{ID: "every", Long: "every", Help: "Run periodically on a duration such as \"30 seconds\" or \"5 minutes\"", ValueName: "every"},
					{ID: "cron", Long: "cron", Help: "Run on a cron schedule such as \"0 9 * * 1-5\"", ValueName: "cron"},
					{ID: "event_server", Long: "event-server", Help: "MCP server name for a SEP-3415 push event trigger", ValueName: "event-server"},
					{ID: "event", Long: "event", Help: "MCP event name for a SEP-3415 push event trigger", ValueName: "event"},
					{ID: "event_args", Long: "event-args", Help: "JSON object of arguments for an MCP event subscription", ValueName: "event-args"},
					{ID: "time_zone", Long: "time-zone", Help: "IANA time zone", ValueName: "time-zone"},
					{ID: "expires", Long: "expires", Help: "Expiration time (ISO, zoned wall-clock, or \"in 8 hours\")", ValueName: "expires"},
					{ID: "send_to", Long: "send-to", Help: "Each run sends to this session of the project (ses_…), as vibest send does; with no target, to the creating session", ValueName: "session"},
					{ID: "run_agent", Long: "run-agent", Help: "Each run starts a new session of this agent, as vibest run --agent does", ValueName: "agent"},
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
					{ID: "at", Long: "at", Help: "New trigger: run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\"", ValueName: "at"},
					{ID: "every", Long: "every", Help: "New trigger: run periodically on a duration such as \"5 minutes\"", ValueName: "every"},
					{ID: "cron", Long: "cron", Help: "New trigger: run on a cron schedule such as \"0 9 * * 1-5\"", ValueName: "cron"},
					{ID: "time_zone", Long: "time-zone", Help: "IANA time zone of the new trigger", ValueName: "time-zone"},
					{ID: "send_to", Long: "send-to", Help: "New target: each run sends to this session of the project (ses_…)", ValueName: "session"},
					{ID: "run_agent", Long: "run-agent", Help: "New target: each run starts a new session of this agent", ValueName: "agent"},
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
