package cli

import (
	"errors"
	"strings"
	"syscall"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

const (
	hcInstallVersion        = "0.1.22"
	hcRuntime               = "hc"
	defaultHerdrReleasesURL = "https://releases.herdr.dev"
)

func onboardCommand() *Command {
	return &Command{
		Name:      "onboard",
		About:     "Choose the default runtime and harness",
		LongAbout: "Set up where vibest runs agents and which coding agent it starts: pick a terminal runtime (offering to install herdr-core when none is found) and a harness, and save both as defaults in vibest.json; an installed harness that needs a change outside vibest is offered as in vibest harness setup. Works outside a git repository. Only the user runs this",
		Run:       onboardRun,
		Prints:    "plain text: the questions and the setup steps, in this terminal",
	}
}

func onboardRun(m *Matches) int {
	return runUserCommand("onboard", func(client *api.Client, _ api.PingResult, _ string) error {
		return runOnboardWith(client, TerminalUI{}, onboardEnvFromEnv())
	})
}

type OnboardEnv struct {
	Home        string
	PathEnv     string
	BinDir      string
	HCVersion   string
	ReleasesURL string
}

func localBinFrom(hcInstallDir, homeEnv string) string {
	if hcInstallDir != "" {
		return hcInstallDir
	}
	return pathJoin(pathJoin(homeEnv, ".local"), "bin")
}

func onboardEnvFromEnv() OnboardEnv {
	pathEnv, _ := sock.NonEmptyEnv("PATH")
	installDir, _ := sock.NonEmptyEnv("HC_INSTALL_DIR")
	home, _ := sock.NonEmptyEnv("HOME")
	version, ok := sock.NonEmptyEnv("HC_VERSION")
	if !ok {
		version = hcInstallVersion
	}
	releases, ok := sock.NonEmptyEnv("HERDR_RELEASES_URL")
	if !ok {
		releases = defaultHerdrReleasesURL
	}
	return OnboardEnv{
		Home:        sock.VibestHome(),
		PathEnv:     pathEnv,
		BinDir:      localBinFrom(installDir, home),
		HCVersion:   version,
		ReleasesURL: strings.TrimRight(releases, "/"),
	}
}

func chooseRuntime(client *api.Client, ui Ui, env OnboardEnv, reuse, saveWithoutAsking bool) (string, error) {
	saved := ""
	if reuse {
		saved, _ = savedSettingIn(env.Home, "defaultRuntime")
	}
	interactive := ui.IsInteractive()
	if saved != "" && !interactive {
		if err := ensureRuntime(client, saved, env); err != nil {
			return "", err
		}
		return saved, nil
	}
	found, err := availableRuntimes(client, env)
	if err != nil {
		return "", err
	}
	if saved != "" {
		for _, kind := range found {
			if kind == saved {
				if err := ensureRuntime(client, saved, env); err != nil {
					return "", err
				}
				return saved, nil
			}
		}
	}
	if !interactive {
		return "", nil
	}
	if len(found) == 0 {
		installed, err := installHC(client, ui, env)
		if err != nil {
			return "", err
		}
		if err := saveSettingIn(env.Home, "defaultRuntime", installed, ui); err != nil {
			return "", err
		}
		return installed, nil
	}
	picked := found[0]
	if len(found) > 1 {
		labels := make([]string, len(found))
		for i, kind := range found {
			labels[i] = runtimeLabel(kind)
		}
		index, ok := ui.AskChoice("Where should vibest run its agents?", labels)
		if !ok {
			return "", errors.New(launchFailed("no runtime chosen; pass --runtime"))
		}
		picked = found[index]
	}
	if err := ensureRuntime(client, picked, env); err != nil {
		return "", err
	}
	if saveWithoutAsking || (len(found) > 1 && ui.AskConfirm("Save "+runtimeLabel(picked)+" as your default runtime for plain terminals?", true)) {
		if err := saveSettingIn(env.Home, "defaultRuntime", picked, ui); err != nil {
			return "", err
		}
	}
	return picked, nil
}

func chooseHarness(client *api.Client, ui Ui, env OnboardEnv, saveWithoutAsking bool) (string, error) {
	var rows api.HarnessListResponse
	if err := client.GetJSON(api.EndpointHarnessList.Path, &rows); err != nil {
		return "", err
	}
	var usable []string
	for _, row := range rows.Data {
		if row.Status.Available != nil {
			usable = append(usable, row.HarnessId)
		}
	}
	if len(usable) == 1 {
		if saveWithoutAsking {
			if err := saveSettingIn(env.Home, "defaultHarness", usable[0], ui); err != nil {
				return "", err
			}
		}
		return usable[0], nil
	}
	if len(usable) == 0 || !ui.IsInteractive() {
		return "", nil
	}
	index, ok := ui.AskChoice("Choose a coding agent:", usable)
	if !ok {
		return "", errors.New(launchFailed("no coding agent chosen; pass --harness"))
	}
	picked := usable[index]
	if saveWithoutAsking || ui.AskConfirm("Save "+picked+" as your default coding agent?", true) {
		if err := saveSettingIn(env.Home, "defaultHarness", picked, ui); err != nil {
			return "", err
		}
	}
	return picked, nil
}

func runOnboardWith(client *api.Client, ui Ui, env OnboardEnv) error {
	if current, ok := savedSettingIn(env.Home, "defaultRuntime"); ok {
		ui.WriteStdout("Your default runtime is " + runtimeLabel(current) + ".")
	}
	runtime, err := chooseRuntime(client, ui, env, false, true)
	if err != nil {
		return err
	}
	if runtime == "" {
		return errors.New(launchFailed("vibest onboard asks questions: run it on an interactive terminal"))
	}
	if _, err := setupHarnesses(client, ui, nil); err != nil {
		return err
	}
	harness, err := chooseHarness(client, ui, env, true)
	if err != nil {
		return err
	}
	agent := harness
	if agent == "" {
		agent = "none is ready; install Claude Code, Pi, agy or Grok Build, then run vibest onboard again"
	}
	summary := []string{"Runtime: " + runtimeLabel(runtime), "Coding agent: " + agent}
	if harness != "" {
		summary = append(summary, "Ready. Run vibest in any git repository to start.")
	}
	ui.WriteStdout(strings.Join(summary, "\n"))
	return nil
}

func pathJoin(base, name string) string {
	switch {
	case strings.HasPrefix(name, "/") || base == "":
		return name
	case strings.HasSuffix(base, "/"):
		return base + name
	}
	return base + "/" + name
}

func launchFailed(message string) string {
	return "SessionLaunchFailed: " + message
}

func checkProtocol(socket string, ping api.PingResult) error {
	if pingMatchesProtocol(ping) {
		return nil
	}
	return errors.New(formatIncompatibleServer(socket, ping))
}

func connectServerAt(socket string, headers api.CallerHeaders, startOnUnreachable bool) (*api.Client, api.PingResult, error) {
	client := api.Unix(socket)
	ping, err := client.Ping()
	if err != nil {
		apiErr, ok := asAPIError(err)
		if !startOnUnreachable || !ok || !apiErr.IsConnectError() {
			return nil, api.PingResult{}, err
		}
		options, err := api.ServerOptionsFromEnv()
		if err != nil {
			return nil, api.PingResult{}, err
		}
		if ping, err = api.EnsureServer(options); err != nil {
			return nil, api.PingResult{}, err
		}
	}
	if err := checkProtocol(socket, ping); err != nil {
		return nil, api.PingResult{}, err
	}
	return client.WithHeaders(headers), ping, nil
}

func connectServer(headers api.CallerHeaders) (*api.Client, api.PingResult, error) {
	return connectServerAt(socketPath(), headers, true)
}

func runUserServer(command string, action func(*api.Client, api.PingResult, string) error) error {
	if err := checkUserOnly(command); err != nil {
		return err
	}
	cwd, err := syscall.Getwd()
	if err != nil {
		return errors.New(launchFailed("could not read current directory: " + sock.OSErrorText(err)))
	}
	if !utf8.ValidString(cwd) {
		return errors.New(launchFailed("current directory is not valid UTF-8"))
	}
	client, ping, err := connectServer(api.UserHeaders(nil))
	if err != nil {
		return err
	}
	return action(client, ping, cwd)
}

func runUserCommand(command string, action func(*api.Client, api.PingResult, string) error) int {
	if err := runUserServer(command, action); err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	return 0
}
