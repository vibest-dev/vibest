package cli

func updateCommand() *Command {
	return &Command{
		Name:      "update",
		About:     "Update vibest the way it was installed",
		LongAbout: "Update vibest the way it was installed. install.sh takes a GitHub release; npm takes that exact version from the registry, with the package manager that installed it. Then replaces the running vibestd and asks whether to restart agents still on the old version, keeping their conversations. A stable install updates to the newest stable release; a beta install updates to the newest release of either channel",
		Args: []*Arg{
			{ID: "beta", Long: "beta", Help: "Update to the newest release, beta or stable", Action: SetTrue},
			{ID: "stable", Long: "stable", Help: "Update to the newest stable release only", Action: SetTrue},
			{ID: "yes", Long: "yes", Help: "Restart agents still on the old version without asking. For a shell with no terminal", Action: SetTrue},
			{ID: "restart_agents_after", Long: "restart-agents-after", ValueName: "RESTART_AGENTS_AFTER", Hide: true, AllowNegative: true, Validate: integerValue},
		},
		Run: updateRun,
	}
}

func updateRun(m *Matches) int {
	return notPorted(m)
}
