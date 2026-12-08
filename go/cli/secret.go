package cli

func secretCommand() *Command {
	return &Command{
		Name:                "secret",
		About:               "Secrets stored by the user and used by name",
		LongAbout:           "manage secrets agents use by name",
		SubcommandRequired:  true,
		ArgRequiredElseHelp: true,
		Subcommands: []*Command{
			{
				Name:  "list",
				About: "list secret names, never values",
				Args: []*Arg{
					{ID: "format", Long: "format", Help: "Output format", ValueName: "FORMAT", Defaults: []string{"default"}, Choices: []string{"default", "json"}},
				},
				Run: secretList,
			},
			{
				Name:  "has",
				About: "check that secrets exist (exit 0 only when all do)",
				Args: []*Arg{
					{ID: "names", Help: "Secret names", ValueName: "NAMES", Action: Append, Min: 1, Max: Unbounded, Required: true},
					{ID: "format", Long: "format", Help: "Output format", ValueName: "FORMAT", Defaults: []string{"default"}, Choices: []string{"default", "json"}},
				},
				Run: secretHas,
			},
			{
				Name:  "get",
				About: "show a secret's description; --reveal prints the value",
				Args: []*Arg{
					{ID: "name", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "NAME", Required: true},
					{ID: "reveal", Long: "reveal", Help: "Print the value (the user only; refused in agent sessions)", Action: SetTrue},
				},
				Run: secretGet,
			},
			{
				Name:  "set",
				About: "store a secret, read with echo off or from stdin",
				Args: []*Arg{
					{ID: "name", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "NAME", Required: true},
					{ID: "description", Long: "description", Help: "What the secret is for", ValueName: "DESCRIPTION"},
				},
				Run: secretSet,
			},
			{
				Name:  "rm",
				About: "remove a secret",
				Args: []*Arg{
					{ID: "name", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "NAME", Required: true},
				},
				Run: secretRm,
			},
			{
				Name:  "import",
				About: "import the values of a .env file",
				Args: []*Arg{
					{ID: "file", Help: ".env file to import", ValueName: "FILE", Required: true},
				},
				Run: secretImport,
			},
			{
				Name:  "read",
				About: "print a file with stored values shown as <vibest-secret:NAME> placeholders",
				Args: []*Arg{
					{ID: "file", Help: "File to read", ValueName: "FILE", Required: true},
				},
				Run: secretRead,
			},
			{
				Name:  "write",
				About: "write a file, replacing <vibest-secret:NAME> placeholders with stored values",
				Args: []*Arg{
					{ID: "file", Help: "File to write", ValueName: "FILE", Required: true},
					{ID: "content", Long: "content", Help: "Content with <vibest-secret:NAME> placeholders (default: stdin)", ValueName: "CONTENT"},
				},
				Run: secretWrite,
			},
		},
	}
}

func secretList(m *Matches) int {
	return notPorted(m)
}

func secretHas(m *Matches) int {
	return notPorted(m)
}

func secretGet(m *Matches) int {
	return notPorted(m)
}

func secretSet(m *Matches) int {
	return notPorted(m)
}

func secretRm(m *Matches) int {
	return notPorted(m)
}

func secretImport(m *Matches) int {
	return notPorted(m)
}

func secretRead(m *Matches) int {
	return notPorted(m)
}

func secretWrite(m *Matches) int {
	return notPorted(m)
}
