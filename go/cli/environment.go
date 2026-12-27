package cli

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"

	"rsc.io/qr"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

var (
	uuidV4   = regexp.MustCompile(sock.EnvironmentIDPattern)
	uuidForm = regexp.MustCompile("(?i)^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
)

func environmentIDValue(text string) error {
	if !uuidV4.MatchString(text) {
		return errors.New("expected a lowercase UUID v4 from vibest environment ls")
	}
	return nil
}

func environmentValue(text string) error {
	if uuidForm.MatchString(text) {
		return environmentIDValue(text)
	}
	return nil
}

func environmentFlag() *Arg {
	return &Arg{ID: "routeEnvironmentId", Long: "environment", ValueName: "environment", Help: "Send the call to another environment, by its name or UUID (vibest environment ls); its paths stay as given", Validate: environmentValue, Environments: savedEnvironments}
}

func environmentArg(among func(api.EnvironmentListResponse) []namedEnvironment) *Arg {
	return &Arg{ID: "environmentId", ValueName: "environment", Help: "The environment's name or UUID from vibest environment ls", Required: true, Validate: environmentValue, Environments: among}
}

type namedEnvironment struct {
	name, id, reached, status string
}

func (e namedEnvironment) String() string {
	return e.name + ", " + e.reached + ", " + e.status + ", " + e.id
}

func savedEnvironments(page api.EnvironmentListResponse) []namedEnvironment {
	var saved []namedEnvironment
	for _, each := range page.Data {
		reached := "invite code"
		if each.Target.Ssh != nil {
			reached = "ssh " + each.Target.Ssh.Destination
		}
		saved = append(saved, namedEnvironment{each.Name, each.EnvironmentID, reached, string(each.Status)})
	}
	return saved
}

func connectedText(connected bool) string {
	if connected {
		return "connected"
	}
	return "not connected"
}

func guestsAndPhones(page api.EnvironmentListResponse) []namedEnvironment {
	var allowed []namedEnvironment
	for _, each := range page.Guests {
		allowed = append(allowed, namedEnvironment{each.Name, each.EnvironmentID, "invite code", connectedText(each.Connected)})
	}
	for _, each := range page.Phones {
		allowed = append(allowed, namedEnvironment{each.Name, each.PhoneId, "phone", connectedText(each.Connected)})
	}
	return allowed
}

func environmentNotFound(given string) error {
	return bridgeError(guidance("EnvironmentNotFound", "unknown environment "+strconv.Quote(given), "Run `vibest environment ls` and use a listed name or UUID.", "caller"))
}

func environmentNamed(ui Ui, name string, among []namedEnvironment) (string, error) {
	var found, similar []namedEnvironment
	for _, each := range among {
		if each.name == name {
			found = append(found, each)
		}
		if strings.EqualFold(each.name, name) {
			similar = append(similar, each)
		}
	}
	if len(found) == 0 {
		found = similar
	}
	var choices []string
	for _, each := range found {
		choices = append(choices, each.String())
	}
	switch {
	case len(found) == 0:
		return "", environmentNotFound(name)
	case len(found) == 1:
		return found[0].id, nil
	case ui.IsInteractive():
		if picked, ok := ui.AskChoice("Select environment", choices); ok {
			return found[picked].id, nil
		}
	}
	return "", bridgeError(guidance("AmbiguousEnvironment", strconv.Itoa(len(found))+" environments are named "+name+":\n  "+strings.Join(choices, "\n  "), "Use the UUID of the one you mean.", "caller"))
}

func resolveEnvironments(ui Ui, m *Matches) error {
	for _, arg := range m.Command.Args {
		given, ok := m.Value(arg.ID)
		if arg.Environments == nil || !ok || uuidForm.MatchString(given) {
			continue
		}
		caller, ok := callerOf(m)
		if !ok {
			return errors.New(noCurrentDir)
		}
		page, err := caller.environments()
		if err != nil {
			return err
		}
		id, err := environmentNamed(ui, given, arg.Environments(page))
		if err != nil {
			return err
		}
		m.values[arg.ID] = []string{id}
	}
	return nil
}

func environmentPath(endpoint api.Endpoint, id string) string {
	return strings.Replace(endpoint.Path, "{environmentId}", id, 1)
}

func environmentCommand() *Command {
	return &Command{
		Name:      "environment",
		About:     "Environments vibestd reaches over ssh or by an invite code",
		LongAbout: "Environments this vibestd connects to over ssh or by an invite code, so vibest run --environment <environment> can run agents there. vibest environment ls gives this computer's environmentId and lists the others in data; choose by id, since names can repeat. Pass --environment <id> to vibest run to start an agent there, in its checkout of this repository at this commit, and to send, result, read, interrupt, stop, archive and handoff for a session that lives there. A message from there carries its <environment-id>; answer with it. The issue of such an agent stays here, and you keep its status, not the agent. Keep --worktree, --split, --env and --runtime-session for this computer. vibest session link needs only a session's full id; it finds the computer. A notice that starts with \"<session> on <environment-id> (<name>):\" is about a session there.",
		Subcommands: []*Command{
			{
				Name:  "add",
				About: "Connect to an environment's vibestd, over ssh or with an invite code, and keep it",
				Args: []*Arg{
					{ID: "name", Help: "A name for this environment here; commands take it in place of the UUID", ValueName: "name", Required: true},
					{ID: "address", Help: "The same as --ssh <address>", ValueName: "address"},
					{ID: "ssh", Long: "ssh", Help: "Connect over ssh to this address: user@host, user@host:port, or a Host from the ssh config", ValueName: "address"},
					{ID: "invite", Long: inviteFlag, Help: "Connect with the code vibest environment invite printed on that machine. With only a name, add asks for the code in a terminal, which keeps it out of the shell history", ValueName: "code"},
					{ID: "install", Long: "install", Help: "With an ssh address only. Install without asking: when vibest is missing there or older than this one, this version of vibest; when the environment has no terminal runtime, this machine's hc, copied with hc machine add --install", Action: SetTrue},
				},
				Run:    environmentAdd,
				Prints: "one line of JSON: the environment added and its notes",
			},
			{
				Name:      "invite",
				About:     "Let a phone or another environment connect to this one, with no ssh between them",
				LongAbout: "Prints the vibest environment add command to run in the other environment, which can then run agents here, and in a terminal also a QR code for the Vibest app on a phone. It works once, within 10 minutes, and gives control of this environment: give it only to one you trust. Both sides need internet access. Only the user may run it",
				Run:       environmentInvite,
				Prints:    "one line: the command to run in the other environment; in a terminal, the QR code and its link before it",
			},
			{
				Name:  "revoke",
				About: "Stop an environment or a phone that came in by a code from connecting to this one, and close its connection at once. vibest environment ls lists them under guests and phones. Only the user may run it",
				Args: []*Arg{
					environmentArg(guestsAndPhones),
				},
				Run:     environmentRevoke,
				Returns: []string{"environment.revoke"},
			},
			{
				Name:      "upgrade",
				About:     "Install this vibest's version on an environment and restart its vibestd",
				LongAbout: "Install this vibest's exact version on an environment, then restart vibestd there the way vibest upgrade does, and reconnect. An environment added by an invite code is upgraded only for the user, not for an agent, and must be online with vibestd running: it downloads that version itself, from where its vibest was installed, and in a terminal this command asks first whether to restart the agents running there. For one added over ssh, this environment sends the published release archive for that environment's platform over ssh, and that environment checks its SHA-256 against the release's before installing it. An environment keeps one vibest install: where bun or npm installed vibest, that package manager installs this version there from its npm registry instead; an environment with several vibest installs on PATH, or whose vibest is reached through a wrapper script (pnpm, a version manager's shim), is refused with nothing changed and told how to proceed. Over ssh it also works when vibestd there does not answer. Works when the environments cannot talk to each other because their releases differ; a version with no published release is refused",
				Args: []*Arg{
					environmentArg(savedEnvironments),
				},
				Run:    environmentUpgrade,
				Prints: "the environment as one line of JSON; the steps of an upgrade over ssh go to stderr",
			},
			{
				Name:      "login",
				About:     "Log in to an environment from this terminal, so ssh can ask for a password or a code, then reconnect to it at once",
				LongAbout: "Runs ssh to the environment's saved target in this terminal, so ssh can ask for a password, a code or a host key. The login stays up for 10 minutes once unused, and vibestd's connections to that environment ride it; then vibestd reconnects to the environment at once. For an environment vibest environment ls shows as needs_login",
				Args: []*Arg{
					environmentArg(savedEnvironments),
				},
				Run:    environmentLogin,
				Prints: "nothing of its own: it opens an interactive ssh session to that environment",
			},
			{
				Name:    "ls",
				About:   "This environment's ID, the environments it connects to (their IDs, connection status, runtimes and whether their terminals are visible here) and those that may connect to it: environments under guests, phones under phones. Use vibest api experimental.environment.load --environment-id <environment-id> to read one environment's load",
				Run:     environmentLs,
				Returns: []string{"environment.list"},
			},
			{
				Name:    "remove",
				About:   "Forget an environment and stop its connection. Agents there keep running; adding it again delivers their results",
				Aliases: []string{"rm"},
				Args: []*Arg{
					environmentArg(savedEnvironments),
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

func environmentInvite(m *Matches) int {
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		_, invited, err := answerAs[api.EnvironmentInvited](client.Answer("POST", api.EndpointEnvironmentInvite.Path, nil, nil))
		if err != nil {
			return 1, err
		}
		if invited.Url != nil && isTerminal(os.Stdout.Fd()) {
			drawn, err := qrText(*invited.Url)
			if err != nil {
				return 1, err
			}
			WriteStdout(drawn)
			WriteStdoutLine(*invited.Url)
			notice("Phone: scan the code with the Vibest app, or paste the link")
		}
		WriteStdoutLine("vibest environment add " + invited.Name + " --" + inviteFlag + " " + invited.Code)
		notice("Run it in the other environment. Whoever uses it controls this one; it works once, within 10 minutes")
		return 0, nil
	})
}

const (
	qrMargin = 2
	qrBlack  = 16
	qrWhite  = 231
)

func qrText(text string) (string, error) {
	code, err := qr.Encode(text, qr.L)
	if err != nil {
		return "", err
	}
	color := func(x, y int) int {
		if code.Black(x, y) {
			return qrBlack
		}
		return qrWhite
	}
	var out strings.Builder
	for y := -qrMargin; y < code.Size+qrMargin; y += 2 {
		for x := -qrMargin; x < code.Size+qrMargin; x++ {
			top, bottom := color(x, y), color(x, y+1)
			cell := "▄"
			if top == bottom {
				cell = " "
			}
			fmt.Fprintf(&out, "\x1b[38;5;%d;48;5;%dm%s", bottom, top, cell)
		}
		out.WriteString("\x1b[0m\n")
	}
	return out.String(), nil
}

func environmentRevoke(m *Matches) int {
	id, _ := m.Value("environmentId")
	return executeAnswer(m, "DELETE", environmentPath(api.EndpointEnvironmentRevoke, id), nil)
}

const (
	inviteFlag       = "invite"
	inviteCodePrefix = "vbi1_"
)

func environmentAddByCode(m *Matches, name string) int {
	if m.Flag("install") {
		return exitText("InvalidInput: --install works only with --ssh <address>; an invite code comes from a machine that already runs vibest")
	}
	code, given := m.Value("invite")
	if !given {
		if !isTerminal(os.Stdin.Fd()) {
			return exitText("InvalidInput: give --ssh <address>, or --" + inviteFlag + " <code> with the code vibest environment invite prints on the other machine")
		}
		typed, err := readSecret("Invite code (from vibest environment invite on " + name + ")")
		if err != nil {
			return exitWith(err)
		}
		code = strings.TrimSpace(typed)
	}
	return executeAnswer(m, "POST", api.EndpointEnvironmentAdd.Path, api.EnvironmentAddRequest{Name: name, Target: api.EnvironmentDestination{Iroh: &api.EnvironmentDestinationIroh{Code: code}}})
}

func environmentAdd(m *Matches) int {
	name, _ := m.Value("name")
	if name == "" {
		return exitText("InvalidInput: environment name must not be empty")
	}
	target, overSSH := m.Value("ssh")
	address, plain := m.Value("address")
	_, byCode := m.Value("invite")
	if overSSH && plain || (overSSH || plain) && byCode {
		return invalidInput(m, "give only one of --ssh <address>, <address> and --"+inviteFlag+" <code>")
	}
	if plain {
		target = address
	}
	if !overSSH && !plain {
		return environmentAddByCode(m, name)
	}
	if strings.HasPrefix(target, inviteCodePrefix) {
		return exitText("InvalidInput: that is an invite code, not an ssh address; run vibest environment add " + name + " --" + inviteFlag + " <code>")
	}
	payload := api.EnvironmentAddRequest{Name: name, Target: api.EnvironmentDestination{Ssh: &api.EnvironmentDestinationSsh{Destination: target}}}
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
				return 1, bridgeError(apiErrorLine(err) + "\n" + offer + "; vibest environment add " + name + " --ssh " + target + " --install installs vibest " + Version + " there")
			}
			if !askConfirm(offer+". Install vibest "+Version+" there?", true) {
				return 1, err
			}
			if err := installOn(target, at, url, releases); err != nil {
				return 1, bridgeError(err.Error())
			}
			if added, err = client.Answer("POST", api.EndpointEnvironmentAdd.Path, nil, payload); err != nil {
				return 1, err
			}
		}
		if code, err := printAnswer(added); err != nil {
			return code, err
		}
		var answer api.EnvironmentAdded
		var page api.EnvironmentPage
		if api.Decode(added, &answer) != nil || client.GetJSON(api.EndpointEnvironmentList.Path, &page) != nil {
			return 0, nil
		}
		for _, listed := range page.Data {
			if listed.EnvironmentID == answer.Environment.EnvironmentID {
				return offerHC(TerminalUI{}, m.Flag("install"), name, target, listed, hcHere(), runToStderr)
			}
		}
		return 0, nil
	})
}

// offerHC installs hc on an environment just added with no terminal runtime online, through hc's own
// machine add --install, which copies this machine's hc there. A runtime already there is never touched.
// listed is the environment's row from environment ls: the add answer carries no runtimes.
func offerHC(ui Ui, install bool, name, target string, listed api.EnvironmentInfo, hc string, run func(string, ...string) int) (int, error) {
	if listed.Status != api.EnvironmentInfoStatusConnected {
		return 0, nil
	}
	for _, runtime := range listed.Runtimes {
		if runtime.Status == api.RuntimeStatusStatusOnline {
			return 0, nil
		}
	}
	command := "hc machine add --name " + name + " --install " + target
	if hc == "" {
		ui.WriteStderr("Note: " + name + " has no terminal runtime, and this machine has no hc to copy there: install herdr-core here with " + hcInstallScript + ", then run " + command)
		return 0, nil
	}
	if !install && (!ui.IsInteractive() || !ui.AskConfirm(name+" has no terminal runtime. Install hc there?", true)) {
		ui.WriteStderr("Note: " + name + " has no terminal runtime; " + command + " copies this machine's hc there, as vibest environment add " + name + " --ssh " + target + " --install does when adding")
		return 0, nil
	}
	if code := run(hc, "machine", "add", "--name", name, "--install", target); code != 0 {
		return 1, bridgeError("installing hc on " + name + " failed (exit " + strconv.Itoa(code) + "); run " + command)
	}
	return 0, nil
}

func hcHere() string {
	env := currentHostEnv()
	return findHCIn(env.PathEnv, env.BinDir)
}

// runToStderr runs a command with its output on stderr, so stdout keeps one JSON line.
func runToStderr(file string, args ...string) int {
	command := exec.Command(file, args...)
	command.Stdin, command.Stdout, command.Stderr = os.Stdin, os.Stderr, os.Stderr
	return exitCodeOf(command.Run())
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
