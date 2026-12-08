package cli

func statusCommand() *Command {
	return &Command{
		Name:      "status",
		About:     "This vibest, vibestd and the terminal runtimes",
		LongAbout: "This vibest, whether vibestd is running, this machine's load when vibestd is running, and the terminal runtimes it has. Does not start vibestd",
		Run:       statusRun,
	}
}

func statusRun(m *Matches) int {
	return notPorted(m)
}
