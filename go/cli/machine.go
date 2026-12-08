package cli

func machineCommand() *Command {
	return &Command{
		Name:                "machine",
		About:               "Machines vibestd reaches over ssh",
		LongAbout:           "Machines this vibestd connects to over ssh, so vibest run --machine can run agents there. Only the user runs these",
		SubcommandRequired:  true,
		ArgRequiredElseHelp: true,
		Subcommands: []*Command{
			{
				Name:  "add",
				About: "Connect to a machine's vibestd over ssh and keep it",
				Args: []*Arg{
					{ID: "name", Help: "The name --machine uses", ValueName: "NAME", Required: true},
					{ID: "target", Help: "An ssh target: user@host, user@host:port, or a Host from the ssh config", ValueName: "TARGET", Required: true},
				},
				Run: machineAdd,
			},
			{
				Name:  "ls",
				About: "The machines this vibestd connects to: connection, runtimes, whether this machine shows their terminals, and their load (cores, CPU in use, memory, working executions; loadError when it cannot be read). JSON",
				Run:   machineLs,
			},
			{
				Name:    "remove",
				About:   "Forget a machine and stop its connection. Agents there keep running; adding it again delivers their results",
				Aliases: []string{"rm"},
				Args: []*Arg{
					{ID: "name", ValueName: "NAME", Required: true},
				},
				Run: machineRemove,
			},
		},
	}
}

func machineAdd(m *Matches) int {
	return notPorted(m)
}

func machineLs(m *Matches) int {
	return notPorted(m)
}

func machineRemove(m *Matches) int {
	return notPorted(m)
}
