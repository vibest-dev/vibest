package cli

import "github.com/vibest-dev/vibest/go/api"

func machineCommand() *Command {
	return &Command{
		Name:      "machine",
		About:     "Machines vibestd reaches over ssh",
		LongAbout: "Machines this vibestd connects to over ssh, so vibest run --machine can run agents there. Only the user runs these",
		Subcommands: []*Command{
			{
				Name:  "add",
				About: "Connect to a machine's vibestd over ssh and keep it",
				Args: []*Arg{
					{ID: "name", Help: "The name --machine uses", ValueName: "NAME", Required: true},
					{ID: "target", Help: "An ssh target: user@host, user@host:port, or a Host from the ssh config", ValueName: "TARGET", Required: true},
					{ID: "install", Long: "install", Help: "When vibest is missing there or older than this one, install this version there without asking (without a terminal, add fails instead)", Action: SetTrue},
				},
				Run: machineAdd,
			},
			{
				Name:      "update",
				About:     "Install this vibest's version on a machine over ssh and restart its vibestd; its agents keep running",
				LongAbout: "Install this vibest's exact version on a machine over its saved ssh target, then restart vibestd there the way vibest update does, and reconnect. This machine sends the published release archive for that machine's platform over ssh, and that machine checks its SHA-256 against the release's before installing it. Works when the machines cannot talk to each other; a version with no published release is refused",
				Args: []*Arg{
					{ID: "name", ValueName: "NAME", Required: true},
				},
				Run: machineUpdate,
			},
			{
				Name:      "login",
				About:     "Log in to a machine from this terminal, so ssh can ask for a password or a code, then reconnect to it at once",
				LongAbout: "Runs ssh to the machine's saved target in this terminal, so ssh can ask for a password, a code or a host key. The login stays up for 10 minutes once unused, and vibestd's connections to that machine ride it; then vibestd reconnects to the machine at once. For a machine vibest api machine.list shows as needs_login",
				Args: []*Arg{
					{ID: "name", ValueName: "NAME", Required: true},
				},
				Run: machineLogin,
			},
		},
	}
}

func machineAddedLine(added api.MachineAddResponse) string {
	prefix := []rune(added.Id)
	if len(prefix) > 8 {
		prefix = prefix[:8]
	}
	return "added " + added.Name + ": vibestd " + added.Vibestd + " (" + string(prefix) + "), vibest " + added.Version + "; connected"
}

func machineNoteLine(note api.MachineAddResponseNotesItem) string {
	line := "note"
	if note.Plugin != nil {
		line += " (" + *note.Plugin + ")"
	}
	line += ": " + note.Message
	if note.Fix != nil {
		line += "; fix: " + *note.Fix
	}
	return line
}

func machineAdd(m *Matches) int {
	if refusedToAgent("machine add") {
		return 1
	}
	name, _ := m.Value("name")
	if name == "" {
		WriteStderrLine("InvalidInput: machine name must not be empty")
		return 1
	}
	target, _ := m.Value("target")
	payload := api.MachineAddRequest{Name: name, Target: target}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var added api.MachineAddResponse
		if err := client.PostJSON(api.EndpointMachineAdd.Path, payload, &added); err != nil {
			offer, at := installOffer(target)
			if offer == "" {
				return 1, err
			}
			url, urlErr := releaseURL()
			if urlErr != nil {
				return 1, bridgeError(apiErrorLine(err) + "\n" + offer + "; " + urlErr.Error())
			}
			if !m.Flag("install") {
				if !isInteractive() {
					return 1, bridgeError(apiErrorLine(err) + "\n" + offer + "; vibest machine add " + name + " " + target + " --install installs vibest " + Version + " there")
				}
				if !askConfirm(offer+". Install vibest "+Version+" there?", true) {
					return 1, err
				}
			}
			if err := installOn(target, at, url); err != nil {
				return 1, bridgeError(err.Error())
			}
			if err := client.PostJSON(api.EndpointMachineAdd.Path, payload, &added); err != nil {
				return 1, err
			}
		}
		WriteStdoutLine(machineAddedLine(added))
		for _, note := range added.Notes {
			WriteStdoutLine(machineNoteLine(note))
		}
		return 0, nil
	})
}
