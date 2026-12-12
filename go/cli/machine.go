package cli

import (
	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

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
					{ID: "name", Help: "The name --machine uses", ValueName: "name", Required: true},
					{ID: "target", Help: "An ssh target: user@host, user@host:port, or a Host from the ssh config", ValueName: "target", Required: true},
					{ID: "install", Long: "install", Help: "When vibest is missing there or older than this one, install this version there without asking (without a terminal, add fails instead)", Action: SetTrue},
				},
				Run:    machineAdd,
				Prints: "plain text: the machine added and its notes",
			},
			{
				Name:      "upgrade",
				About:     "Install this vibest's version on a machine over ssh and restart its vibestd; its agents keep running",
				LongAbout: "Install this vibest's exact version on a machine over its saved ssh target, then restart vibestd there the way vibest upgrade does, and reconnect. This machine sends the published release archive for that machine's platform over ssh, and that machine checks its SHA-256 against the release's before installing it. A machine keeps one vibest install: where bun or npm installed vibest, that package manager installs this version there from its npm registry instead; a machine with several vibest installs on PATH, or whose vibest is reached through a wrapper script (pnpm, a version manager's shim), is refused with nothing changed and told how to proceed. Works when the machines cannot talk to each other; a version with no published release is refused",
				Args: []*Arg{
					{ID: "name", ValueName: "name", Required: true},
				},
				Run:    machineUpgrade,
				Prints: "plain text: each step of the upgrade on that machine",
			},
			{
				Name:      "login",
				About:     "Log in to a machine from this terminal, so ssh can ask for a password or a code, then reconnect to it at once",
				LongAbout: "Runs ssh to the machine's saved target in this terminal, so ssh can ask for a password, a code or a host key. The login stays up for 10 minutes once unused, and vibestd's connections to that machine ride it; then vibestd reconnects to the machine at once. For a machine vibest machine ls shows as needs_login",
				Args: []*Arg{
					{ID: "name", ValueName: "name", Required: true},
				},
				Run:    machineLogin,
				Prints: "nothing of its own: it opens an interactive ssh session to that machine",
			},
			{
				Name:    "ls",
				About:   "The machines this vibestd connects to: connection, runtimes, and whether this machine shows their terminals (here). JSON; vibest api machine.load --machine <name> reads one machine's load",
				Run:     machineLs,
				Returns: []string{"machine.list"},
			},
			{
				Name:    "remove",
				About:   "Forget a machine and stop its connection. Agents there keep running; adding it again delivers their results",
				Aliases: []string{"rm"},
				Args: []*Arg{
					{ID: "name", ValueName: "name", Required: true},
				},
				Run:     machineRemove,
				Returns: []string{"machine.remove"},
			},
		},
	}
}

func machineLs(m *Matches) int {
	if refusedToAgent("machine ls") {
		return 1
	}
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	if _, err := ensureServer(socketPath(), false); err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	body, err := requestAt(caller, "GET", "/api/machine")
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	parsed, err := sock.ParseJSON(body)
	if _, ok := member(parsed, "data").([]any); err != nil || !ok {
		WriteStderrLine("InvalidResponse: malformed machine list")
		return 1
	}
	writeJSONLine(parsed)
	return 0
}

func machineRemove(m *Matches) int {
	if refusedToAgent("machine remove") {
		return 1
	}
	name, _ := m.Value("name")
	if name == "" {
		WriteStderrLine("InvalidInput: machine name must not be empty")
		return 1
	}
	return executeJSON("DELETE", "/api/machine/"+sock.EncodeURIComponent(name), nil, writeJSONLine)
}

func machineAddedLine(added api.MachineAddResponse) string {
	machine := added.Machine
	prefix := []rune(machine.MachineId)
	if len(prefix) > 8 {
		prefix = prefix[:8]
	}
	version := ""
	if machine.Version != nil {
		version = ", vibest " + *machine.Version
	}
	return "added " + machine.Name + " (" + string(prefix) + ")" + version + "; connected"
}

func machineNoteLine(note api.MachineAddedNotesItem) string {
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
	payload := api.MachineAddRequest{Name: name, Target: api.MachineTarget{Type: "ssh", Destination: target}}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		if m.Flag("install") {
			if err := installIfBehind(target); err != nil {
				return 1, err
			}
		}
		var added api.MachineAddResponse
		if err := client.PostJSON(api.EndpointMachineAdd.Path, payload, &added); err != nil {
			if m.Flag("install") {
				return 1, err
			}
			offer, at := installOffer(target)
			if offer == "" {
				return 1, err
			}
			if refused := at.refusal(target); refused != nil {
				return 1, bridgeError(apiErrorLine(err) + "\n" + refused.Error())
			}
			url, releases, urlErr := releaseURL()
			if urlErr != nil {
				return 1, bridgeError(apiErrorLine(err) + "\n" + offer + "; " + urlErr.Error())
			}
			if !isInteractive() {
				return 1, bridgeError(apiErrorLine(err) + "\n" + offer + "; vibest machine add " + name + " " + target + " --install installs vibest " + Version + " there")
			}
			if !askConfirm(offer+". Install vibest "+Version+" there?", true) {
				return 1, err
			}
			if err := installOn(target, at, url, releases); err != nil {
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

func installIfBehind(target string) error {
	offer, at := installOffer(target)
	if offer == "" {
		return nil
	}
	if refused := at.refusal(target); refused != nil {
		return bridgeError(refused.Error())
	}
	url, releases, err := releaseURL()
	if err != nil {
		return bridgeError(offer + "; " + err.Error())
	}
	if err := installOn(target, at, url, releases); err != nil {
		return bridgeError(err.Error())
	}
	return nil
}
