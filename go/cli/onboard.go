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
		About:     "Choose the default agent, harness and runtime",
		LongAbout: "Set your vibest defaults in vibest.json: the agent definition a new session runs as (vibest agent ls, general preselected), the harness (the coding CLI the agent runs in) and the terminal runtime where agent terminals open (offering to install herdr-core when none is found). Only harnesses and runtimes usable on this machine are listed; when one is found it is taken. An installed harness that needs a change outside vibest is offered as in vibest harness setup. Works outside a git repository",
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
	version, ok := sock.NonEmptyEnv("HC_VERSION")
	if !ok {
		version = hcInstallVersion
	}
	releases, ok := sock.NonEmptyEnv("HERDR_RELEASES_URL")
	if !ok {
		releases = defaultHerdrReleasesURL
	}
	return OnboardEnv{
		Home:        homes.Vibest,
		PathEnv:     pathEnv,
		BinDir:      localBinFrom(installDir, homes.User),
		HCVersion:   version,
		ReleasesURL: strings.TrimRight(releases, "/"),
	}
}

func onlyOne(what, name string, ui Ui) {
	ui.WriteStdout("Default " + what + ": " + name + " (the only one found)")
}

func indexOf(ids []string, id string) int {
	for i, entry := range ids {
		if entry == id {
			return i
		}
	}
	return -1
}

func chooseRuntime(client *api.Client, ui Ui, env OnboardEnv, reuse bool) (string, error) {
	saved, _ := setting(savedDefaults(env.Home).DefaultVibestRuntime)
	interactive := ui.IsInteractive()
	if reuse && saved != "" && !interactive {
		if err := ensureRuntime(client, saved, env); err != nil {
			return "", err
		}
		return saved, nil
	}
	found, err := availableRuntimes(client, env)
	if err != nil {
		return "", err
	}
	if reuse && indexOf(found, saved) >= 0 {
		if err := ensureRuntime(client, saved, env); err != nil {
			return "", err
		}
		return saved, nil
	}
	if !interactive {
		return "", nil
	}
	if len(found) == 0 {
		installed, err := installHC(client, ui, env)
		if err != nil {
			return "", err
		}
		if err := saveDefaults(env.Home, api.ConfigDefaults{DefaultVibestRuntime: &installed}, ui); err != nil {
			return "", err
		}
		return installed, nil
	}
	picked := found[0]
	if len(found) == 1 {
		onlyOne("runtime", runtimeName(picked), ui)
	} else {
		labels := make([]string, len(found))
		for i, kind := range found {
			labels[i] = runtimeLabel(kind)
		}
		index, ok := ui.AskDefault("Default runtime (where agent terminals open):", labels, max(indexOf(found, saved), 0))
		if !ok {
			return "", errors.New(launchFailed("no runtime chosen; pass --runtime"))
		}
		picked = found[index]
	}
	if err := ensureRuntime(client, picked, env); err != nil {
		return "", err
	}
	if err := saveDefaults(env.Home, api.ConfigDefaults{DefaultVibestRuntime: &picked}, ui); err != nil {
		return "", err
	}
	return picked, nil
}

func chooseHarness(client *api.Client, ui Ui, env OnboardEnv) (string, error) {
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
	if len(usable) == 0 {
		return "", nil
	}
	picked := usable[0]
	if len(usable) == 1 {
		onlyOne("harness", picked, ui)
	} else {
		saved, _ := setting(savedDefaults(env.Home).DefaultVibestHarness)
		index, ok := ui.AskDefault("Default harness (the coding CLI the agent runs in):", usable, max(indexOf(usable, saved), 0))
		if !ok {
			return "", errors.New(launchFailed("no harness chosen; pass --harness"))
		}
		picked = usable[index]
	}
	if err := saveDefaults(env.Home, api.ConfigDefaults{DefaultVibestHarness: &picked}, ui); err != nil {
		return "", err
	}
	return picked, nil
}

func chooseAgent(client *api.Client, ui Ui, prompt, preferred string) (api.AgentPageDataItem, error) {
	var page api.AgentListResponse
	if err := client.GetJSON(api.EndpointAgentList.Path, &page); err != nil {
		return api.AgentPageDataItem{}, err
	}
	order := []string{"general", "coordinator"}
	for _, row := range page.Data {
		order = append(order, row.AgentId)
	}
	var rows []api.AgentPageDataItem
	var ids []string
	width := 0
	for _, id := range order {
		for _, row := range page.Data {
			if row.AgentId == id && indexOf(ids, id) < 0 {
				ids = append(ids, id)
				rows = append(rows, row)
				width = max(width, utf8.RuneCountInString(id))
			}
		}
	}
	if len(rows) == 0 {
		return api.AgentPageDataItem{}, nil
	}
	preselected := indexOf(ids, preferred)
	if preselected < 0 {
		preselected = max(indexOf(ids, "general"), 0)
	}
	labels := make([]string, len(rows))
	for i, row := range rows {
		labels[i] = row.AgentId + strings.Repeat(" ", width+3-utf8.RuneCountInString(row.AgentId)) + row.Description
		if i == preselected {
			labels[i] += "   (default)"
		}
	}
	index, ok := ui.AskDefault(prompt, labels, preselected)
	if !ok {
		return api.AgentPageDataItem{}, errors.New(launchFailed("no agent chosen; pass --agent"))
	}
	return rows[index], nil
}

func preferredAgent(home string) string {
	if saved, ok := setting(savedDefaults(home).DefaultVibestAgent); ok {
		return saved
	}
	return "general"
}

func configShown(home string) string {
	config := pathJoin(home, "vibest.json")
	if rest, ok := strings.CutPrefix(config, homes.User+"/"); ok && homes.User != "" {
		return "~/" + rest
	}
	return config
}

func runOnboardWith(client *api.Client, ui Ui, env OnboardEnv) error {
	if !ui.IsInteractive() {
		return errors.New(launchFailed("vibest onboard asks questions: run it on an interactive terminal"))
	}
	if _, plain := readPlainSettings(pathJoin(env.Home, "vibest.json")); !plain {
		return errors.New(launchFailed(configShown(env.Home) + " has comments or is not plain JSON, so vibest onboard cannot save defaultVibestAgent, defaultVibestHarness or defaultVibestRuntime there: make it plain JSON and run vibest onboard again, or set those keys yourself"))
	}
	ui.WriteStdout("Set your vibest defaults (saved in " + configShown(env.Home) + "; change them any time):")
	agent, err := chooseAgent(client, ui, "Default agent:", preferredAgent(env.Home))
	if err != nil {
		return err
	}
	if agent.AgentId != "" {
		if err := saveDefaults(env.Home, api.ConfigDefaults{DefaultVibestAgent: &agent.AgentId}, ui); err != nil {
			return err
		}
	}
	if _, err := setupHarnesses(client, ui, nil); err != nil {
		return err
	}
	harness, err := chooseHarness(client, ui, env)
	if err != nil {
		return err
	}
	if harness == "" {
		return errors.New(launchFailed("no harness can start on this machine: install Claude Code (claude), Pi (pi), agy or Grok Build (grok), or finish its setup (vibest doctor says what is missing), then run vibest onboard again"))
	}
	runtime, err := chooseRuntime(client, ui, env, false)
	if err != nil {
		return err
	}
	ui.WriteStdout(strings.Join([]string{"Saved defaults:", "  agent    " + agent.AgentId, "  harness  " + harness, "  runtime  " + runtimeName(runtime), "Run vibest in any git repository to start."}, "\n"))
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
		options, err := api.ServerOptionsFor(homes.Vibest)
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
		return exitWith(err)
	}
	return 0
}
