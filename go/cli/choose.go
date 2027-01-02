package cli

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
)

var harnessInstallers = []struct{ id, name, command string }{
	{"claude", "Claude Code", "curl -fsSL https://claude.ai/install.sh | bash"},
	{"codex", "Codex", "curl -fsSL https://chatgpt.com/codex/install.sh | sh"},
	{"pi", "Pi", "curl -fsSL https://pi.dev/install.sh | sh"},
	{"grok", "Grok Build", "curl -fsSL https://x.ai/cli/unified/install.sh | bash"},
	{"agy", "Antigravity", "curl -fsSL https://antigravity.google/cli/install.sh | bash"},
	{"opencode", "OpenCode", "curl -fsSL https://opencode.ai/v2/install | bash"},
	{"copilot", "GitHub Copilot", "curl -fsSL https://gh.io/copilot-install | bash"},
	{"qwen", "Qwen Code", "curl -fsSL https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.sh | bash"},
	{"kimi", "Kimi Code", "curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash"},
	{"vibe", "Mistral Vibe", "curl -LsSf https://mistral.ai/vibe/install.sh | bash"},
	{"kilo", "Kilo", "curl -fsSL https://kilo.ai/cli/install | bash"},
	{"omp", "oh-my-pi", "curl -fsSL https://omp.sh/install | sh"},
}

func noHarnessHelp() string {
	help := "no coding agent can start on this machine. Install one, then run vibest again:"
	for _, installer := range harnessInstallers {
		help += fmt.Sprintf("\n  %-16s%s", installer.name, installer.command)
	}
	return help
}

func harnessInstaller(id string) string {
	for _, installer := range harnessInstallers {
		if installer.id == id {
			return installer.command
		}
	}
	return ""
}

func installHarnessFix(id, binary string) string {
	if command := harnessInstaller(id); command != "" {
		return command
	}
	return "install " + id + " so that " + binary + " is on PATH"
}

func missingHarness(row api.HarnessInfo) error {
	why := row.Status.Missing.Message + "\nNext: Install it, then run vibest again"
	command := harnessInstaller(row.HarnessId)
	if command == "" {
		return errors.New(launchFailed(why + "."))
	}
	return errors.New(launchFailed(why + ":\n  " + command))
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
	if slices.Contains(found, saved) {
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
	if len(found) == 0 {
		var err error
		if rows, err = listAfterReadingLoginPathAgain(client, rows); err != nil {
			return nil, nil, err
		}
		found, labels, help = usableAmong(rows.Data)
	}
	if len(found) == 0 {
		return nil, nil, errors.New(launchFailed(help))
	}
	return found, labels, nil
}

func firstThatCannotStart(rows []api.HarnessInfo) string {
	for _, row := range rows {
		if row.Status.Missing != nil || row.Status.Outdated != nil {
			return row.HarnessId
		}
	}
	return ""
}

func listAfterReadingLoginPathAgain(client *api.Client, rows api.HarnessListResponse) (api.HarnessListResponse, error) {
	id := firstThatCannotStart(rows.Data)
	if id == "" {
		return rows, nil
	}
	var again api.HarnessListResponse
	if _, err := client.Answer("GET", harnessGetPath(id), nil, nil); err != nil {
		return again, err
	}
	err := client.GetJSON(api.EndpointHarnessList.Path, &again)
	return again, err
}

func usableAmong(rows []api.HarnessInfo) ([]api.HarnessInfo, []string, string) {
	var found []api.HarnessInfo
	var labels []string
	help := noHarnessHelp()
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

func refuseWithoutHarness(client *api.Client, cmd entryArgs, home string) error {
	chosen := cmd.Harness
	if chosen == nil {
		chosen = savedDefaults(home).DefaultVibestHarness
	}
	id, ok := setting(chosen)
	if !ok {
		_, _, err := usableHarnesses(client)
		return err
	}
	if cmd.harnessSession() != api.EntryHarnessSessionNew {
		return nil
	}
	var row api.HarnessInfo
	if client.GetJSON(harnessGetPath(id), &row) != nil || row.Status.Missing == nil {
		return nil
	}
	if cmd.Harness == nil {
		if found, _, _ := usableHarnesses(client); len(found) > 0 {
			return nil
		}
	}
	return missingHarness(row)
}

func withInstallCommand(client *api.Client, refused error) error {
	apiErr, ok := asAPIError(refused)
	if !ok || apiErr.Kind != api.ErrTagged || !slices.Contains([]string{"SessionLaunchFailed", "HarnessUnavailable"}, apiErr.Tagged.Tag) {
		return refused
	}
	var rows api.HarnessListResponse
	if client.GetJSON(api.EndpointHarnessList.Path, &rows) != nil {
		return refused
	}
	for _, row := range rows.Data {
		if missing := row.Status.Missing; missing != nil && missing.Message == apiErr.Tagged.Message {
			return missingHarness(row)
		}
	}
	return refused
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
	if len(page.Data) == 0 {
		return api.AgentPageDataItem{}, nil
	}
	width := 0
	for _, row := range page.Data {
		width = max(width, utf8.RuneCountInString(row.AgentId))
	}
	labels := make([]string, len(page.Data))
	for i, row := range page.Data {
		labels[i] = row.AgentId + strings.Repeat(" ", width+3-utf8.RuneCountInString(row.AgentId)) + row.Description
	}
	index, ok := ui.AskDefault(prompt, labels, 0)
	if !ok {
		return api.AgentPageDataItem{}, errors.New(launchFailed("no agent chosen; pass --agent"))
	}
	return page.Data[index], nil
}
