package cli

import "github.com/vibest-dev/vibest/go/api"

func harnessCommand() *Command {
	return &Command{
		Name:      "harness",
		About:     "Harnesses: list, models and setup",
		LongAbout: "The harnesses vibest runs",
		Subcommands: []*Command{
			{
				Name:      "list",
				Operation: api.EndpointHarnessList.ID,
				About:     "The harnesses, a page: {data, cursor}; each with id, binary, version, status (type available, or missing, outdated, setup or plugin with the message saying why it cannot start) and listing (type pending, listed with listedAt, or failed with listedAt and the message). Answers at once and never waits on model listing; vibest harness models lists the models. --machine lists another machine's. This is the whole machine",
				Args: []*Arg{
					{ID: "machine", Long: "machine", Help: "List another machine's harnesses. Asked each time", ValueName: "MACHINE", Validate: nonEmpty},
				},
				Run: harnessList,
			},
			{
				Name:      "models",
				Operation: api.EndpointHarnessModels.ID,
				About:     "The models a harness accepts, as the harness reports them: id, name, default and provider when it has one. With a harness it prints that harness's page: {data, cursor}, or fails with HarnessListingFailed and the reason when its listing failed, or HarnessUnavailable when it cannot start. Without one it asks every available harness at once and prints one entry per harness: harness and data, or harness and error. Lists are kept for 5 minutes (30 seconds after a failure) and listed again in the background when older; a harness's first listing after vibestd starts can take up to 15 seconds. Start a session with an entry's harness, provider and model id",
				Args: []*Arg{
					{ID: "harness", Help: "Only this harness", ValueName: "harness"},
					{ID: "provider", Long: "provider", Help: "Only this provider's models. A harness with no provider option refuses it", ValueName: "PROVIDER"},
				},
				Run: harnessModels,
			},
			{
				Name:  "setup",
				About: "Set up a harness that needs a change outside vibest before vibest can start it (agy: register vibest's plugin in ~/.gemini/config/plugins.json). Shows the file and the exact change and asks before writing; a harness you decline stays unavailable. Leave the harness out to check every installed one. Only the user runs this",
				Args: []*Arg{
					{ID: "harness", Help: "Only this harness", ValueName: "HARNESS"},
				},
				Run: harnessSetup,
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
				Name:      "list",
				Operation: api.EndpointAgentList.ID,
				About:     "The agent definitions, a page: {data, cursor, invalid}; each with its description, system prompt, the plugin that added it and the harness, provider and model it starts on when a run names none; invalid lists each definition file that failed to load and why",
				Args: []*Arg{
					{ID: "machine", Long: "machine", Help: "Ask another machine, whose own definitions its sessions run as", ValueName: "MACHINE", Validate: nonEmpty},
				},
				Run: agentList,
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
				Name:      "create",
				Operation: api.EndpointAutomationCreate.ID,
				About:     "Create a scheduled (at/every/cron) or MCP event automation. --at, --every, --cron, --event-server, --event, --event-args and --tz are an adapter for the trigger field, --prompt, --code, --code-file and --args for the action field",
				Args: []*Arg{
					{ID: "name", Help: "Short label for this automation", ValueName: "name", Required: true},
					{ID: "at", Long: "at", Help: "Run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\"", ValueName: "AT"},
					{ID: "every", Long: "every", Help: "Run periodically on a duration such as \"30 seconds\" or \"5 minutes\"", ValueName: "EVERY"},
					{ID: "cron", Long: "cron", Help: "Run on a cron schedule such as \"0 9 * * 1-5\"", ValueName: "CRON"},
					{ID: "event_server", Long: "event-server", Help: "MCP server name for a SEP-3415 push event trigger", ValueName: "EVENT_SERVER"},
					{ID: "event", Long: "event", Help: "MCP event name for a SEP-3415 push event trigger", ValueName: "EVENT"},
					{ID: "event_args", Long: "event-args", Help: "JSON object of arguments for an MCP event subscription", ValueName: "EVENT_ARGS"},
					{ID: "tz", Long: "tz", Help: "IANA time zone", ValueName: "TZ"},
					{ID: "expires", Long: "expires", Help: "Expiration time (ISO, zoned wall-clock, or \"in 8 hours\")", ValueName: "EXPIRES"},
					{ID: "prompt", Long: "prompt", Help: "Prompt text to deliver when triggered", ValueName: "PROMPT"},
					{ID: "code", Long: "code", Help: "CodeMode JavaScript gate body to run with 0 LLM tokens", ValueName: "CODE"},
					{ID: "code_file", Long: "code-file", Help: "Read CodeMode JavaScript gate body from a file", ValueName: "CODE_FILE"},
					{ID: "args", Long: "args", Help: "JSON value passed to CodeMode gate as input.args", ValueName: "ARGS"},
					{ID: "to_session_id", Long: "to-session-id", Help: "Deliver to this existing session (action.to.sessionId)", ValueName: "TO_SESSION_ID"},
					{ID: "to_agent", Long: "to-agent", Help: "Deliver to a new session of this agent definition (action.to.agent)", ValueName: "TO_AGENT"},
				},
				Run: automationCreate,
			},
			{
				Name:      "update",
				Operation: api.EndpointAutomationUpdate.ID,
				About:     "Change an automation in place: its trigger, script or prompt, or target; only the given fields change. A new script is checked like create, and once it passes the failure count is cleared and a paused automation resumes. --at, --every, --cron and --tz are an adapter for the trigger field, --code-file for code",
				Args: []*Arg{
					{ID: "automationId", Help: "Automation id (aut_...)", ValueName: "automationId", Required: true, Validate: nonEmpty},
					{ID: "at", Long: "at", Help: "New trigger: run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\"", ValueName: "AT"},
					{ID: "every", Long: "every", Help: "New trigger: run periodically on a duration such as \"5 minutes\"", ValueName: "EVERY"},
					{ID: "cron", Long: "cron", Help: "New trigger: run on a cron schedule such as \"0 9 * * 1-5\"", ValueName: "CRON"},
					{ID: "tz", Long: "tz", Help: "IANA time zone of the new trigger", ValueName: "TZ"},
					{ID: "prompt", Long: "prompt", Help: "New prompt text of a prompt automation", ValueName: "PROMPT"},
					{ID: "code", Long: "code", Help: "New CodeMode JavaScript gate body of a code automation", ValueName: "CODE"},
					{ID: "code_file", Long: "code-file", Help: "Read the new CodeMode JavaScript gate body from a file", ValueName: "CODE_FILE"},
					{ID: "to_session_id", Long: "to-session-id", Help: "New target: deliver to this session (to.sessionId)", ValueName: "TO_SESSION_ID"},
					{ID: "to_agent", Long: "to-agent", Help: "New target: deliver to a new session of this agent (to.agent)", ValueName: "TO_AGENT"},
				},
				Run: automationUpdate,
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
			{ID: "shell", Help: "The shell to complete in", ValueName: "SHELL", Required: true, Choices: []string{"bash", "zsh", "fish"}},
		},
		Run: completionRun,
	}
}
