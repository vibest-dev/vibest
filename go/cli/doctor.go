package cli

func doctorCommand() *Command {
	return &Command{
		Name:      "doctor",
		About:     "Check that vibest can work here",
		LongAbout: "Check that vibest can work here: the harnesses, vibestd, the runtimes agents run in, and plugins. Each problem says how to fix it. Starts vibestd when it is not running",
		Run:       doctorRun,
	}
}

func doctorRun(m *Matches) int {
	return notPorted(m)
}
