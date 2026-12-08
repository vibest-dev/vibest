package cli

func onboardCommand() *Command {
	return &Command{
		Name:      "onboard",
		About:     "Choose the default runtime and harness",
		LongAbout: "Set up where vibest runs agents and which coding agent it starts: pick a terminal runtime (offering to install herdr-core when none is found) and a harness, and save both as defaults in vibest.json; an installed harness that needs a change outside vibest is offered as in vibest harness setup. Works outside a git repository. Only the user runs this",
		Run:       onboardRun,
	}
}

func onboardRun(m *Matches) int {
	return notPorted(m)
}
