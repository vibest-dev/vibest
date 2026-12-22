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
					{ID: "key", Help: "The vibest.json key to set", ValueName: "key", Required: true, Choices: []string{"defaultVibestAgent", "defaultVibestHarness", "defaultVibestRuntime"}},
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
		"defaultVibestAgent    " + agent,
		"defaultVibestHarness  " + shownSetting(settingOrNil(defaults.DefaultVibestHarness)),
		"defaultVibestRuntime  " + shownSetting(settingOrNil(defaults.DefaultVibestRuntime)),
		"Set one: vibest config set <key> <value>",
	}
}

func configSet(m *Matches) int {
	key, _ := m.Value("key")
	value, _ := m.Value("value")
	return runUserCommand("config set", func(client *api.Client, ping api.PingResult, _ string) error {
		return setDefault(client, ping, TerminalUI{}, homes.Vibest, key, value)
	})
}

func setDefault(client *api.Client, ping api.PingResult, ui Ui, home, key, value string) error {
	known, defaults, err := defaultFor(client, ping, key, value)
	if err != nil {
		return err
	}
	if !slices.Contains(known, value) {
		return errors.New("InvalidInput: unknown " + key + " " + value + "; one of: " + strings.Join(known, ", "))
	}
	if _, plain := readPlainSettings(pathJoin(home, "vibest.json")); !plain {
		return errors.New("InvalidInput: " + configShown(home) + " has comments or is not plain JSON, so vibest config set cannot save " + key + " there: make it plain JSON and run it again, or edit the file yourself")
	}
	if err := saveDefaults(home, defaults, ui); err != nil {
		return err
	}
	ui.WriteStdout(key + ": " + value + " (saved in " + configShown(home) + ")")
	return nil
}

func defaultFor(client *api.Client, ping api.PingResult, key, value string) ([]string, api.ConfigDefaults, error) {
	var known []string
	switch key {
	case "defaultVibestAgent":
		var page api.AgentListResponse
		err := client.GetJSON(api.EndpointAgentList.Path, &page)
		for _, row := range page.Data {
			known = append(known, row.AgentId)
		}
		return known, api.ConfigDefaults{DefaultVibestAgent: &value}, err
	case "defaultVibestHarness":
		var page api.HarnessListResponse
		err := client.GetJSON(api.EndpointHarnessList.Path, &page)
		for _, row := range page.Data {
			known = append(known, row.HarnessId)
		}
		return known, api.ConfigDefaults{DefaultVibestHarness: &value}, err
	default:
		for _, runtime := range ping.Runtimes {
			known = append(known, runtime.Kind)
		}
		return known, api.ConfigDefaults{DefaultVibestRuntime: &value}, nil
	}
}
