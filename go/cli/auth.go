package cli

func authCommand() *Command {
	return &Command{
		Name:                "auth",
		About:               "Model provider integrations and saved keys",
		LongAbout:           "manage integrations and credentials",
		SubcommandRequired:  true,
		ArgRequiredElseHelp: true,
		Subcommands: []*Command{
			{
				Name:  "list",
				About: "list integrations and credentials",
				Args: []*Arg{
					{ID: "format", Long: "format", Help: "Output format", ValueName: "FORMAT", Defaults: []string{"default"}, Choices: []string{"default", "json"}},
				},
				Run: authList,
			},
			{
				Name:  "login",
				About: "connect an integration",
				Args: []*Arg{
					{ID: "target", Help: "Integration ID or name", ValueName: "TARGET"},
					{ID: "method", Long: "method", Help: "Authentication method ID", ValueName: "METHOD"},
					{ID: "answers", Long: "answer", Help: "Provider form answer (key=value; repeat for multiple fields)", ValueName: "ANSWERS", Action: Append},
				},
				Run: authLogin,
			},
			{
				Name:  "logout",
				About: "log out of a saved account",
				Args: []*Arg{
					{ID: "target", Help: "Integration ID or name", ValueName: "TARGET"},
					{ID: "credential", Help: "Credential ID or label (opens an account picker when omitted)", ValueName: "CREDENTIAL"},
				},
				Run: authLogout,
			},
			{
				Name:  "switch",
				About: "switch the active account for an integration",
				Args: []*Arg{
					{ID: "target", Help: "Integration ID or name", ValueName: "TARGET"},
					{ID: "credential", Help: "Credential ID or label (opens an account picker when omitted)", ValueName: "CREDENTIAL"},
				},
				Run: authSwitch,
			},
		},
	}
}

func loginCommand() *Command {
	return &Command{
		Name:  "login",
		About: "Connect an integration (alias for auth login)",
		Hide:  true,
		Args: []*Arg{
			{ID: "target", Help: "Integration ID or name", ValueName: "TARGET"},
			{ID: "method", Long: "method", Help: "Authentication method ID", ValueName: "METHOD"},
			{ID: "answers", Long: "answer", Help: "Provider form answer (key=value; repeat for multiple fields)", ValueName: "ANSWERS", Action: Append},
		},
		Run: authLogin,
	}
}

func authList(m *Matches) int {
	return notPorted(m)
}

func authLogin(m *Matches) int {
	return notPorted(m)
}

func authLogout(m *Matches) int {
	return notPorted(m)
}

func authSwitch(m *Matches) int {
	return notPorted(m)
}
