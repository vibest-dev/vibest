package cli

func skillCommand() *Command {
	return &Command{
		Name:                "skill",
		About:               "Built-in skills: list and read them",
		LongAbout:           "The skills built into this vibest, the same version as the CLI: how agents use vibest. Works without vibestd and outside a repository",
		SubcommandRequired:  true,
		ArgRequiredElseHelp: true,
		Subcommands: []*Command{
			{
				Name:  "ls",
				About: "Each built-in skill with its description, as JSON",
				Run:   skillLs,
			},
			{
				Name:  "get",
				About: "Print a skill's SKILL.md as Markdown",
				Args: []*Arg{
					{ID: "name", Help: "A built-in skill, as vibest skill ls names it", ValueName: "NAME", Required: true},
				},
				Run: skillGet,
			},
		},
	}
}

func skillLs(m *Matches) int {
	return notPorted(m)
}

func skillGet(m *Matches) int {
	return notPorted(m)
}
