package cli

import (
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
)

const noHarnessHelp = "no harness can start on this machine: install Claude Code (claude), Pi (pi), agy or Grok Build (grok), or finish its setup (vibest doctor says what is missing), then run vibest again"

func onlyOne(key, name string, ui Ui) {
	ui.WriteStdout(key + ": " + name + " (the only one found)")
}

func indexOf(ids []string, id string) int {
	for i, entry := range ids {
		if entry == id {
			return i
		}
	}
	return -1
}

func chooseRuntime(client *api.Client, ui Ui, env HostEnv) (string, error) {
	saved, _ := setting(savedDefaults(env.Home).DefaultVibestRuntime)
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
	if indexOf(found, saved) >= 0 {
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
		onlyOne("defaultVibestRuntime", runtimeName(picked), ui)
	} else {
		labels := make([]string, len(found))
		for i, kind := range found {
			labels[i] = runtimeLabel(kind)
		}
		index, ok := ui.AskDefault("Default runtime (where agent terminals open):", labels, 0)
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

func willSaveHarness(client *api.Client, home string) (bool, error) {
	if _, saved := setting(savedDefaults(home).DefaultVibestHarness); saved {
		return false, nil
	}
	if _, plain := readPlainSettings(pathJoin(home, "vibest.json")); !plain {
		return false, nil
	}
	var plugins api.PluginListResponse
	if err := client.GetJSON(api.EndpointPluginList.Path, &plugins); err != nil {
		return false, err
	}
	for _, plugin := range plugins.Data {
		if plugin.Status == api.PluginPageDataItemStatusActive && !strings.HasPrefix(plugin.Source, "builtin:") {
			return false, nil
		}
	}
	var agents api.AgentListResponse
	if err := client.GetJSON(api.EndpointAgentList.Path, &agents); err != nil {
		return false, err
	}
	preferred := preferredAgent(home)
	for _, agent := range agents.Data {
		if agent.AgentId == preferred && agent.Harness != nil {
			return false, nil
		}
	}
	return true, nil
}

func chooseHarness(client *api.Client, ui Ui, home string) (string, error) {
	var rows api.HarnessListResponse
	if err := client.GetJSON(api.EndpointHarnessList.Path, &rows); err != nil {
		return "", err
	}
	var found []api.HarnessInfo
	var labels []string
	for _, row := range rows.Data {
		switch {
		case row.Status.Available != nil:
			labels = append(labels, row.HarnessId)
		case row.Status.Setup != nil:
			labels = append(labels, row.HarnessId+" (needs setup)")
		default:
			continue
		}
		found = append(found, row)
	}
	if len(found) == 0 {
		return "", errors.New(launchFailed(noHarnessHelp))
	}
	picked := found[0]
	if len(found) == 1 {
		onlyOne("defaultVibestHarness", picked.HarnessId, ui)
	} else {
		index, ok := ui.AskDefault("Which coding agent should vibest open? (saved as defaultVibestHarness)", labels, 0)
		if !ok {
			return "", errors.New(launchFailed("no harness chosen; pass --harness"))
		}
		picked = found[index]
	}
	if picked.Status.Setup != nil {
		if err := setUpChosen(client, ui, picked.HarnessId); err != nil {
			return "", err
		}
	}
	if err := saveDefaults(home, api.ConfigDefaults{DefaultVibestHarness: &picked.HarnessId}, ui); err != nil {
		return "", err
	}
	return picked.HarnessId, nil
}

func setUpChosen(client *api.Client, ui Ui, harness string) error {
	if _, err := setupHarnesses(client, ui, &harness); err != nil {
		return err
	}
	var info api.HarnessInfo
	if err := client.GetJSON(harnessGetPath(harness), &info); err != nil {
		return err
	}
	if info.Status.Available == nil {
		return errors.New(launchFailed(harness + " is not set up, so no session was started"))
	}
	return nil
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
