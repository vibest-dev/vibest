package cli

func serverCommand() *Command {
	return &Command{
		Name:                "server",
		About:               "Start, stop, restart or inspect vibestd",
		LongAbout:           "Start, stop, restart or inspect vibestd, the background process every vibest command talks to",
		SubcommandRequired:  true,
		ArgRequiredElseHelp: true,
		Subcommands: []*Command{
			{
				Name:  "start",
				About: "Start vibestd in the background. Exits 0 when it is already running",
				Run:   serverStart,
			},
			{
				Name:  "stop",
				About: "Stop vibestd. Agents keep running in their terminals. May refuse while work is still finishing. Exits 0 when it is not running",
				Run:   serverStop,
			},
			{
				Name:  "status",
				About: "Whether vibestd is running, with its pid, version, socket and log file. Does not start vibestd",
				Run:   serverStatus,
			},
			{
				Name:  "restart",
				About: "Replace the running vibestd with this vibest, after you confirm. May refuse while work is still finishing. Then asks whether to restart agents still on the old version, keeping their conversations",
				Run:   serverRestart,
			},
		},
	}
}

func serverStart(m *Matches) int {
	return notPorted(m)
}

func serverStop(m *Matches) int {
	return notPorted(m)
}

func serverStatus(m *Matches) int {
	return notPorted(m)
}

func serverRestart(m *Matches) int {
	return notPorted(m)
}
