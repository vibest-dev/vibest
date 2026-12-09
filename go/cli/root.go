package cli

var Version = "0.0.0"

func visibleCommand() *Command {
	root := defaultCommand()
	root.Subcommands = []*Command{
		runCommand(),
		linkCommand(),
		unlinkCommand(),
		projectCommand(),
		harnessCommand(),
		agentCommand(),
		mcpCommand(),
		codemodeCommand(),
		automationCommand(),
		machineCommand(),
		skillCommand(),
		statusCommand(),
		onboardCommand(),
		doctorCommand(),
		completionCommand(),
		updateCommand(),
		serverCommand(),
		authCommand(),
		secretCommand(),
		debugCommand(),
	}
	for i := range Endpoints {
		endpoint := &Endpoints[i]
		graft(root, endpoint.Command[:len(endpoint.Command)-1], endpointCommand(endpoint))
	}
	return root
}

func rootCommand() *Command {
	root := visibleCommand()
	root.Subcommands = append(root.Subcommands, loginCommand(), connectCommand())
	return finish(root)
}

func finish(cmd *Command) *Command {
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
