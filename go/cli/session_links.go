package cli

func sessionCommand() *Command {
	return &Command{
		Name:                "session",
		About:               "Messaging links between sessions",
		LongAbout:           "Manage messaging links between sessions in a project",
		SubcommandRequired:  true,
		ArgRequiredElseHelp: true,
		Subcommands: []*Command{
			{
				Name:  "link",
				About: "Add messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
				Args: []*Arg{
					{ID: "ids", Help: "Session ids (ses_…), or unique prefixes of them", ValueName: "IDS", Action: Append, Min: 1, Max: Unbounded, Required: true},
					{ID: "to", Long: "to", Help: "Link or unlink directed edges from the positional sessions to each --to session", ValueName: "TO", Action: Append},
					{ID: "chain", Long: "chain", Help: "Link or unlink directed edges in sequence: id1 -> id2 -> id3", Action: SetTrue},
				},
				Run: sessionLink,
			},
			{
				Name:  "unlink",
				About: "Remove messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
				Args: []*Arg{
					{ID: "ids", Help: "Session ids (ses_…), or unique prefixes of them", ValueName: "IDS", Action: Append, Min: 1, Max: Unbounded, Required: true},
					{ID: "to", Long: "to", Help: "Link or unlink directed edges from the positional sessions to each --to session", ValueName: "TO", Action: Append},
					{ID: "chain", Long: "chain", Help: "Link or unlink directed edges in sequence: id1 -> id2 -> id3", Action: SetTrue},
				},
				Run: sessionUnlink,
			},
		},
	}
}

func sessionLink(m *Matches) int {
	return notPorted(m)
}

func sessionUnlink(m *Matches) int {
	return notPorted(m)
}
