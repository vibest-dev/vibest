package cli

var Version = "0.0.0"

func visibleCommand() *Command {
	root := defaultCommand()
	root.Subcommands = []*Command{
		runCommand(),
		sessionCommand(),
		projectCommand(),
		harnessCommand(),
		agentCommand(),
		mcpCommand(),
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

func finish(root *Command) *Command {
	help := &Arg{ID: "help", Short: 'h', Long: "help", Help: "Print help", Action: HelpLong, Global: true}
	version := &Arg{ID: "version", Short: 'v', Long: "version", Help: "Show version information", Action: PrintVersion, Global: true}
	build(root, "vibest", "v"+Version, []*Arg{help, version})
	return root
}

func build(cmd *Command, binName, version string, globals []*Arg) {
	cmd.binName = binName
	cmd.version = version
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
	for _, global := range globals {
		copied := *global
		cmd.Args = append(cmd.Args, &copied)
	}
	for _, sub := range cmd.Subcommands {
		build(sub, binName+" "+sub.Name, version, globals)
	}
}
