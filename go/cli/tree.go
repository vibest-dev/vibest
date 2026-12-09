package cli

func harnessCommand() *Command {
	return &Command{
		Name:      "harness",
		About:     "Set up harnesses",
		LongAbout: "The harnesses vibest runs",
		Subcommands: []*Command{
			{
				Name:  "setup",
				About: "Set up a harness that needs a change outside vibest before vibest can start it (agy: register vibest's plugin in ~/.gemini/config/plugins.json). Shows the file and the exact change and asks before writing; a harness you decline stays unavailable. Leave the harness out to check every installed one. Only the user runs this",
				Args: []*Arg{
					{ID: "harness", Help: "Only this harness", ValueName: "HARNESS"},
				},
				Run: harnessSetup,
			},
		},
	}
}

func completionCommand() *Command {
	return &Command{
		Name:      "completion",
		About:     "Print a shell completion script",
		LongAbout: "Print the completion script for bash, zsh or fish to stdout. Hidden commands are left out. Install it once: vibest completion zsh > ~/.zfunc/_vibest (with ~/.zfunc in fpath before compinit), vibest completion bash > ~/.local/share/bash-completion/completions/vibest, or vibest completion fish > ~/.config/fish/completions/vibest.fish",
		Args: []*Arg{
			{ID: "shell", Help: "The shell to complete in", ValueName: "SHELL", Required: true, Choices: []string{"bash", "zsh", "fish"}},
		},
		Run: completionRun,
	}
}
