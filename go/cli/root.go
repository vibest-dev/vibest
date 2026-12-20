package cli

var Version = "0.0.0"

// commandGroups are the root help's command groups, in order. Every visible root command is in one.
var commandGroups = []struct {
	title    string
	commands []string
}{
	{"Session:", []string{"run", "send", "ls", "result", "read", "interrupt", "stop", "handoff", "archive", "session"}},
	{"Project:", []string{"project", "issue", "attention", "automation"}},
	{"Tools:", []string{"mcp", "skill"}},
	{"Others:", []string{"api", "onboard", "agent", "harness", "auth", "secret", "status", "doctor", "server", "environment", "upgrade", "web", "completion"}},
}

func visibleCommand() *Command {
	root := defaultCommand()
	root.Subcommands = []*Command{
		runCommand(),
		apiCommand(),
		sessionCommand(),
		projectCommand(),
		harnessCommand(),
		agentCommand(),
		mcpCommand(),
		automationCommand(),
		environmentCommand(),
		skillCommand(),
		statusCommand(),
		onboardCommand(),
		doctorCommand(),
		completionCommand(),
		upgradeCommand(),
		serverCommand(),
		authCommand(),
		secretCommand(),
		webCommand(),
	}
	for i := range Endpoints {
		endpoint := &Endpoints[i]
		graft(root, endpoint.Command[:len(endpoint.Command)-1], endpointCommand(endpoint))
	}
	for _, group := range commandGroups {
		for _, name := range group.commands {
			if sub := root.subcommand(name); sub != nil {
				sub.Group = group.title
			}
		}
	}
	return root
}

func rootCommand() *Command {
	root := visibleCommand()
	root.Subcommands = append(root.Subcommands, connectCommand())
	return finish(root)
}

func finish(cmd *Command) *Command {
	addFullFlag(cmd)
	next := 1
	for _, arg := range cmd.Args {
		if arg.takesValue() && arg.Max == 0 {
			arg.Min, arg.Max = 1, 1
		}
		if arg.positional() {
			if arg.index == 0 {
				arg.index = next
			}
			next = arg.index + 1
		}
	}
	for _, sub := range cmd.Subcommands {
		finish(sub)
	}
	return cmd
}
