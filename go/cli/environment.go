package cli

import (
	"errors"
	"regexp"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

var uuidV4 = regexp.MustCompile(sock.EnvironmentIDPattern)

func environmentIDValue(text string) error {
	if !uuidV4.MatchString(text) {
		return errors.New("expected a lowercase UUID v4 from vibest environment ls")
	}
	return nil
}

func environmentFlag() *Arg {
	return &Arg{ID: "routeEnvironmentId", Long: "environment-id", ValueName: "uuid", Help: "Send the call to another environment by UUID (vibest environment ls); its paths stay as given", Validate: environmentIDValue}
}

func environmentIDArg() *Arg {
	return &Arg{ID: "environmentId", ValueName: "environment-id", Help: "The environment's UUID from vibest environment ls", Required: true, Validate: environmentIDValue}
}

func environmentPath(endpoint api.Endpoint, id string) string {
	return strings.Replace(endpoint.Path, "{environmentId}", id, 1)
}

func environmentCommand() *Command {
	return &Command{
		Name:      "environment",
		About:     "Environments vibestd reaches over ssh",
		LongAbout: "Environments this vibestd connects to over ssh, so vibest run --environment-id <uuid> can run agents there",
		Subcommands: []*Command{
			{
				Name:  "add",
				About: "Connect to an environment's vibestd over ssh and keep it",
				Args: []*Arg{
					{ID: "name", Help: "A display name for this environment, not its routing ID", ValueName: "name", Required: true},
					{ID: "target", Help: "An ssh target: user@host, user@host:port, or a Host from the ssh config", ValueName: "target", Required: true},
					{ID: "install", Long: "install", Help: "When vibest is missing there or older than this one, install this version there without asking (without a terminal, add fails instead)", Action: SetTrue},
				},
				Run:    environmentAdd,
				Prints: "one line of JSON: the environment added and its notes",
			},
			{
				Name:      "upgrade",
				About:     "Install this vibest's version on an environment over ssh and restart its vibestd; its agents keep running",
				LongAbout: "Install this vibest's exact version on an environment over its saved ssh target, then restart vibestd there the way vibest upgrade does, and reconnect. This environment sends the published release archive for that environment's platform over ssh, and that environment checks its SHA-256 against the release's before installing it. An environment keeps one vibest install: where bun or npm installed vibest, that package manager installs this version there from its npm registry instead; an environment with several vibest installs on PATH, or whose vibest is reached through a wrapper script (pnpm, a version manager's shim), is refused with nothing changed and told how to proceed. Works when the environments cannot talk to each other; a version with no published release is refused",
				Args: []*Arg{
					environmentIDArg(),
				},
				Run:    environmentUpgrade,
				Prints: "plain text: each step of the upgrade on that environment",
			},
			{
				Name:      "login",
				About:     "Log in to an environment from this terminal, so ssh can ask for a password or a code, then reconnect to it at once",
				LongAbout: "Runs ssh to the environment's saved target in this terminal, so ssh can ask for a password, a code or a host key. The login stays up for 10 minutes once unused, and vibestd's connections to that environment ride it; then vibestd reconnects to the environment at once. For an environment vibest environment ls shows as needs_login",
				Args: []*Arg{
					environmentIDArg(),
				},
				Run:    environmentLogin,
				Prints: "nothing of its own: it opens an interactive ssh session to that environment",
			},
			{
				Name:    "ls",
				About:   "This environment's ID and the environments it connects to: their IDs, connection status, runtimes and whether their terminals are visible here. Use vibest api experimental.environment.load --environment-id <uuid> to read one environment's load",
				Run:     environmentLs,
				Returns: []string{"environment.list"},
			},
			{
				Name:    "remove",
				About:   "Forget an environment and stop its connection. Agents there keep running; adding it again delivers their results",
				Aliases: []string{"rm"},
				Args: []*Arg{
					environmentIDArg(),
				},
				Run:     environmentRemove,
				Returns: []string{"environment.remove"},
			},
		},
	}
}

func environmentLs(m *Matches) int {
	caller, ok := callerOf(m)
	if !ok {
		return exitText(noCurrentDir)
	}
	if _, err := ensureServer(socketPath()); err != nil {
		return exitWith(err)
	}
	body, err := requestAt(caller, "GET", api.EndpointEnvironmentList.Path)
	if err != nil {
		return exitWith(err)
	}
	if _, err := printAnswer(body); err != nil {
		return exitWith(err)
	}
	return 0
}

func environmentRemove(m *Matches) int {
	id, _ := m.Value("environmentId")
	return executeAnswer(m, "DELETE", environmentPath(api.EndpointEnvironmentRemove, id), nil)
}

func environmentAdd(m *Matches) int {
	name, _ := m.Value("name")
	if name == "" {
		return exitText("InvalidInput: environment name must not be empty")
	}
	target, _ := m.Value("target")
	payload := api.EnvironmentAddRequest{Name: name, Target: api.EnvironmentTarget{Type: "ssh", Destination: target}}
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		if m.Flag("install") {
			if err := installIfBehind(target); err != nil {
				return 1, err
			}
		}
		added, err := client.Answer("POST", api.EndpointEnvironmentAdd.Path, nil, payload)
		if err != nil {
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
				return 1, bridgeError(apiErrorLine(err) + "\n" + offer + "; vibest environment add " + name + " " + target + " --install installs vibest " + Version + " there")
			}
			if !askConfirm(offer+". Install vibest "+Version+" there?", true) {
				return 1, err
			}
			if err := installOn(target, at, url, releases); err != nil {
				return 1, bridgeError(err.Error())
			}
			return printAnswered(client.Answer("POST", api.EndpointEnvironmentAdd.Path, nil, payload))
		}
		return printAnswer(added)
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
