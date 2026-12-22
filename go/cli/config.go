package cli

import (
	"errors"
	"slices"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
)

func configCommand() *Command {
	return &Command{
		Name:      "config",
		About:     "Show or set your default agent, harness and runtime",
		LongAbout: "Print the defaults a bare vibest uses, from vibest.json: the agent a new session runs as, the harness (the coding CLI the agent runs in) and the runtime where agent terminals open. vibest config set <key> <value> changes one",
		Run:       configShow,
		Prints:    "plain text: the file the defaults are kept in, one line per default, its key then its value (general (default) for an unset agent, not set for an unset harness or runtime), then how to set one",
		Subcommands: []*Command{
			{
				Name:  "set",
				About: "Set one default in vibest.json and keep every other key. Asks nothing, so it works without a terminal and outside a git repository",
				Args: []*Arg{
					{ID: "key", Help: "The default to set, and the vibest.json key it writes: agent is defaultVibestAgent, harness is defaultVibestHarness, runtime is defaultVibestRuntime", ValueName: "key", Required: true, Choices: []string{"agent", "harness", "runtime"}},
					{ID: "value", Help: "An agent (vibest agent ls), a harness (vibest harness ls) or a runtime: hc (herdr-core), rex, herdr or one a plugin adds", ValueName: "value", Required: true},
				},
				Run:    configSet,
				Prints: "plain text: the default it saved",
			},
		},
	}
}

func configShow(*Matches) int {
	for _, line := range configLines(homes.Vibest) {
		WriteStdoutLine(line)
	}
	return 0
}

func configLines(home string) []string {
	defaults := savedDefaults(home)
	agent := "general (default)"
	if saved, ok := setting(defaults.DefaultVibestAgent); ok {
		agent = saved
	}
	return []string{
		"Defaults (" + configShown(home) + "):",
		"agent    " + agent,
		"harness  " + shownSetting(settingOrNil(defaults.DefaultVibestHarness)),
		"runtime  " + shownSetting(settingOrNil(defaults.DefaultVibestRuntime)),
		"Set one: vibest config set <agent|harness|runtime> <value>",
	}
}

func configSet(m *Matches) int {
	key, _ := m.Value("key")
	value, _ := m.Value("value")
	return runUserCommand("config set", func(client *api.Client, _ api.PingResult, _ string) error {
		return setDefault(client, TerminalUI{}, homes.Vibest, key, value)
	})
}

func setDefault(client *api.Client, ui Ui, home, key, value string) error {
	known, defaults, err := defaultFor(client, key, value)
	if err != nil {
		return err
	}
	if !slices.Contains(known, value) {
		return errors.New("InvalidInput: unknown " + key + " " + value + "; one of: " + strings.Join(known, ", "))
	}
	if _, plain := readPlainSettings(pathJoin(home, "vibest.json")); !plain {
		return errors.New("InvalidInput: " + configShown(home) + " has comments or is not plain JSON, so vibest config set cannot save the default " + key + " there: make it plain JSON and run it again, or edit the file yourself")
	}
	if err := saveDefaults(home, defaults, ui); err != nil {
		return err
	}
	ui.WriteStdout("Default " + key + ": " + value + " (saved in " + configShown(home) + ")")
	return nil
}

func defaultFor(client *api.Client, key, value string) ([]string, api.ConfigDefaults, error) {
	var known []string
	switch key {
	case "agent":
		var page api.AgentListResponse
		err := client.GetJSON(api.EndpointAgentList.Path, &page)
		for _, row := range page.Data {
			known = append(known, row.AgentId)
		}
		return known, api.ConfigDefaults{DefaultVibestAgent: &value}, err
	case "harness":
		var page api.HarnessListResponse
		err := client.GetJSON(api.EndpointHarnessList.Path, &page)
		for _, row := range page.Data {
			known = append(known, row.HarnessId)
		}
		return known, api.ConfigDefaults{DefaultVibestHarness: &value}, err
	default:
		rows, err := runtimeDoctor(client)
		for _, row := range rows {
			known = append(known, row.Runtime)
		}
		return known, api.ConfigDefaults{DefaultVibestRuntime: &value}, err
	}
}
