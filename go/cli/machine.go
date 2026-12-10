package cli

import (
	"errors"
	"fmt"
	"sync"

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
				Run: machineAdd,
			},
			{
				Name:      "upgrade",
				About:     "Install this vibest's version on a machine over ssh and restart its vibestd; its agents keep running",
				LongAbout: "Install this vibest's exact version on a machine over its saved ssh target, then restart vibestd there the way vibest upgrade does, and reconnect. This machine sends the published release archive for that machine's platform over ssh, and that machine checks its SHA-256 against the release's before installing it. Works when the machines cannot talk to each other; a version with no published release is refused",
				Args: []*Arg{
					{ID: "name", ValueName: "name", Required: true},
				},
				Run: machineUpgrade,
			},
			{
				Name:      "login",
				About:     "Log in to a machine from this terminal, so ssh can ask for a password or a code, then reconnect to it at once",
				LongAbout: "Runs ssh to the machine's saved target in this terminal, so ssh can ask for a password, a code or a host key. The login stays up for 10 minutes once unused, and vibestd's connections to that machine ride it; then vibestd reconnects to the machine at once. For a machine vibest machine ls shows as needs_login",
				Args: []*Arg{
					{ID: "name", ValueName: "name", Required: true},
				},
				Run: machineLogin,
			},
			{
				Name:  "ls",
				About: "The machines this vibestd connects to: connection, runtimes, whether this machine shows their terminals, and their load (cores, CPU in use, memory, working executions; loadError when it cannot be read). JSON",
				Run:   machineLs,
			},
			{
				Name:    "remove",
				About:   "Forget a machine and stop its connection. Agents there keep running; adding it again delivers their results",
				Aliases: []string{"rm"},
				Args: []*Arg{
					{ID: "name", ValueName: "name", Required: true},
				},
				Run: machineRemove,
			},
		},
	}
}

func stripMachineNoteNulls(notes any) bool {
	return stripEachNulls(notes, "plugin", "fix")
}

func stripEachNulls(items any, keys ...string) bool {
	list, ok := items.([]any)
	if !ok {
		return true
	}
	for _, item := range list {
		entry, ok := item.(*sock.Object)
		if !ok {
			return false
		}
		stripNullFields(entry, keys...)
	}
	return true
}

func transformMachineInfo(value any) (*sock.Object, bool) {
	machine, ok := value.(*sock.Object)
	if !ok {
		return nil, false
	}
	stripNullFields(machine, "why", "vibestd", "version", "kind", "runtimes", "runtimesAt", "notes")
	runtimes, _ := machine.Get("runtimes")
	if list, ok := runtimes.([]any); ok {
		for _, item := range list {
			runtime, ok := item.(*sock.Object)
			if !ok {
				return nil, false
			}
			stripNullFields(runtime, "reason")
			if here, ok := runtime.Get("here"); ok {
				if here, ok := here.(*sock.Object); ok {
					stripNullFields(here, "as", "note")
				}
			}
		}
	}
	notes, _ := machine.Get("notes")
	if !stripMachineNoteNulls(notes) {
		return nil, false
	}
	return machine, true
}

type machineLoad struct {
	load  any
	err   string
	fatal string
}

func classifyLoadResponse(response *sock.Response) machineLoad {
	if response.IsSuccess() {
		value, err := sock.ParseJSON(response.Body)
		if _, ok := value.(*sock.Object); err == nil && ok {
			return machineLoad{load: value}
		}
		return machineLoad{err: "malformed load response"}
	}
	failure := api.ApiErrorFromResponse(response.Status, response.Body)
	switch {
	case failure.IsProtocolRejected():
		return machineLoad{fatal: apiErrorLine(failure)}
	case failure.Kind == api.ErrTagged:
		return machineLoad{err: failure.Tagged.Message}
	}
	return machineLoad{err: fmt.Sprintf("HTTP %d", response.Status)}
}

func fetchMachineLoad(caller CallerContext, name string) machineLoad {
	response, err := socketRequest(caller, "GET", buildQuery("/api/machine/load", queryParam{"machine", &name}))
	if err != nil {
		return machineLoad{err: err.Error()}
	}
	return classifyLoadResponse(response)
}

func enrichMachines(caller CallerContext, machines []*sock.Object) ([]any, error) {
	out := make([]any, len(machines))
	names := make([]string, len(machines))
	for i, machine := range machines {
		name, _ := machine.Get("name")
		text, ok := name.(string)
		if !ok {
			return nil, errors.New("InvalidResponse: machine entry missing name")
		}
		names[i] = text
	}
	loads := make([]machineLoad, len(machines))
	var wait sync.WaitGroup
	for i, name := range names {
		wait.Go(func() { loads[i] = fetchMachineLoad(caller, name) })
	}
	wait.Wait()
	for i, machine := range machines {
		switch result := loads[i]; {
		case result.fatal != "":
			return nil, errors.New(result.fatal)
		case result.load != nil:
			machine.Set("load", result.load)
		default:
			machine.Set("loadError", result.err)
		}
		out[i] = machine
	}
	return out, nil
}

func listMachines(caller CallerContext) ([]any, error) {
	if _, err := ensureServer(socketPath(), false); err != nil {
		return nil, err
	}
	body, err := requestAt(caller, "GET", "/api/machine")
	if err != nil {
		return nil, err
	}
	parsed, err := sock.ParseJSON(body)
	items, ok := member(parsed, "data").([]any)
	if err != nil || !ok {
		return nil, errors.New("InvalidResponse: malformed machine list")
	}
	machines := make([]*sock.Object, len(items))
	for i, item := range items {
		if machines[i], ok = transformMachineInfo(item); !ok {
			return nil, errors.New("InvalidResponse: unexpected machine payload")
		}
	}
	return enrichMachines(caller, machines)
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
	machines, err := listMachines(caller)
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	writeJSONLine(listPage(machines))
	return 0
}

func formatRemoveResponse(name string, value any) (any, bool) {
	response, ok := value.(*sock.Object)
	if !ok {
		return nil, false
	}
	notes, _ := response.Remove("notes")
	list, ok := notes.([]any)
	if !ok || !stripMachineNoteNulls(list) {
		return nil, false
	}
	return sock.NewObject().Set("removed", name).Set("notes", list), true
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
	return executeJSON("DELETE", "/api/machine/"+sock.EncodeURIComponent(name), nil, func(value any) bool {
		formatted, ok := formatRemoveResponse(name, value)
		return ok && writeJSONLine(formatted)
	})
}

func machineAddedLine(added api.MachineAddResponse) string {
	prefix := []rune(added.MachineId)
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
			url, releases, urlErr := releaseURL()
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
