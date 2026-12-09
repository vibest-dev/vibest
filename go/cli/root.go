package cli

var Version = "0.0.0"

func visibleCommand() *Command {
	root := defaultCommand()
	root.Subcommands = []*Command{
		runCommand(),
		apiCommand(),
		machineCommand(),
		harnessCommand(),
		skillCommand(),
		statusCommand(),
		onboardCommand(),
		doctorCommand(),
		completionCommand(),
		updateCommand(),
		serverCommand(),
		authCommand(),
		secretCommand(),
	}
	for i := range Endpoints {
		root.Subcommands = append(root.Subcommands, endpointCommand(&Endpoints[i]))
	}
	return root
}

func rootCommand() *Command {
	root := visibleCommand()
	root.Subcommands = append(root.Subcommands, connectCommand())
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
