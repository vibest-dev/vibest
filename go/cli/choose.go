package cli

import (
	"errors"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
)

const noHarnessHelp = "no coding agent can start on this machine: install Claude Code (claude), Pi (pi), Antigravity (agy), Grok Build (grok) or OpenCode (opencode), or finish its setup (vibest doctor says what is missing), then run vibest again"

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
		ui.WriteStdout("defaultVibestRuntime: " + runtimeNoted(picked, "the only one found"))
	} else {
		labels := make([]string, len(found))
		for i, kind := range found {
			labels[i] = runtimeLabel(kind)
		}
		index, ok := ui.AskDefault("defaultVibestRuntime (where agent terminals open):", labels, 0)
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

func usableHarnesses(client *api.Client) ([]api.HarnessInfo, []string, error) {
	var rows api.HarnessListResponse
	if err := client.GetJSON(api.EndpointHarnessList.Path, &rows); err != nil {
		return nil, nil, err
	}
	found, labels, help := usableAmong(rows.Data)
	missing := slices.IndexFunc(rows.Data, func(row api.HarnessInfo) bool { return row.Status.Missing != nil })
	if len(found) == 0 && missing >= 0 {
		var err error
		if rows, err = listAfterReadingLoginPathAgain(client, rows.Data[missing].HarnessId); err != nil {
			return nil, nil, err
		}
		found, labels, help = usableAmong(rows.Data)
	}
	if len(found) == 0 {
		return nil, nil, errors.New(launchFailed(help))
	}
	return found, labels, nil
}

func listAfterReadingLoginPathAgain(client *api.Client, missing string) (api.HarnessListResponse, error) {
	var rows api.HarnessListResponse
	if err := client.GetJSON(harnessGetPath(missing), new(api.HarnessInfo)); err != nil {
		return rows, err
	}
	err := client.GetJSON(api.EndpointHarnessList.Path, &rows)
	return rows, err
}

func usableAmong(rows []api.HarnessInfo) ([]api.HarnessInfo, []string, string) {
	var found []api.HarnessInfo
	var labels []string
	help := noHarnessHelp
	for _, row := range rows {
		switch {
		case row.Status.Available != nil:
			labels = append(labels, row.HarnessId)
		case row.Status.Setup != nil:
			labels = append(labels, row.HarnessId+" (needs setup)")
		case row.Status.Outdated != nil:
			help = row.Status.Outdated.Message
			continue
		default:
			continue
		}
		found = append(found, row)
	}
	return found, labels, help
}

func refuseWithoutHarness(client *api.Client, named *string, home string) error {
	if _, saved := setting(savedDefaults(home).DefaultVibestHarness); saved || named != nil {
		return nil
	}
	_, _, err := usableHarnesses(client)
	return err
}

func chooseHarness(client *api.Client, ui Ui, home string) (string, error) {
	found, labels, err := usableHarnesses(client)
	if err != nil {
		return "", err
	}
	picked := found[0]
	if len(found) == 1 {
		ui.WriteStdout("defaultVibestHarness: " + picked.HarnessId + " (the only one found)")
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

func chooseAgent(client *api.Client, ui Ui, prompt string) (api.AgentPageDataItem, error) {
	var page api.AgentListResponse
	if err := client.GetJSON(api.EndpointAgentList.Path, &page); err != nil {
		return api.AgentPageDataItem{}, err
	}
	order := []string{"coordinator", "general"}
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
	labels := make([]string, len(rows))
	for i, row := range rows {
		labels[i] = row.AgentId + strings.Repeat(" ", width+3-utf8.RuneCountInString(row.AgentId)) + row.Description
	}
	index, ok := ui.AskDefault(prompt, labels, 0)
	if !ok {
		return api.AgentPageDataItem{}, errors.New(launchFailed("no agent chosen; pass --agent"))
	}
	return rows[index], nil
}
