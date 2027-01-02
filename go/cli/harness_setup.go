package cli

import (
	"errors"
	"path/filepath"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

// question says which file outside vibest gets what, before "Add it?".
func question(plan api.HarnessSetupPageDataItem) string {
	name, thing := plan.Harness, "entry"
	for _, installer := range harnessInstallers {
		if installer.id == plan.Harness {
			name = installer.name
		}
	}
	if plan.Harness == "vibe" {
		thing = "link"
	}
	short := func(path string) string {
		if rest, ok := strings.CutPrefix(path, homes.User+"/"); ok && homes.User != "" {
			return "~/" + rest
		}
		return path
	}
	plugin := filepath.Join(homes.Vibest, "harness", "plugins", plan.Harness)
	return name + " needs one " + thing + " to work with Vibest:\n  " + short(plan.File) + " → " + short(plugin)
}

func harnessSetupPath(harness string) string {
	return strings.ReplaceAll(api.EndpointExperimentalHarnessSetup.Path, "{harness}", sock.EncodeURIComponent(harness))
}

func installedHarnesses(client *api.Client, only *string) ([]string, error) {
	if only != nil {
		return []string{*only}, nil
	}
	var rows api.HarnessListResponse
	if err := client.GetJSON(api.EndpointHarnessList.Path, &rows); err != nil {
		return nil, err
	}
	var ids []string
	for _, row := range rows.Data {
		if row.Status.Missing == nil {
			ids = append(ids, row.HarnessId)
		}
	}
	return ids, nil
}

func setupHarnesses(client *api.Client, ui Ui, only *string) (int, error) {
	ids, err := installedHarnesses(client, only)
	if err != nil {
		return 0, err
	}
	var plans []api.HarnessSetupPageDataItem
	for _, id := range ids {
		var page api.ExperimentalHarnessSetupResponse
		if err := client.GetJSON(harnessSetupPath(id), &page); err != nil {
			return 0, err
		}
		plans = append(plans, page.Data...)
	}
	if len(plans) > 0 && !ui.IsInteractive() {
		names := make([]string, len(plans))
		for i, plan := range plans {
			names[i] = plan.Harness
		}
		return 0, errors.New(launchFailed("setting up " + strings.Join(names, ", ") + " changes a file outside vibest and asks first: run vibest harness setup on an interactive terminal"))
	}
	for _, plan := range plans {
		ui.WriteStdout(question(plan))
		if !ui.AskConfirm("Add it?", false) {
			ui.WriteStdout(plan.File + " is unchanged; " + plan.Harness + " stays unavailable until you run vibest harness setup " + plan.Harness + ".")
			continue
		}
		if err := client.PostNoContent(harnessSetupPath(plan.Harness), api.ExperimentalHarnessInstallRequest{Reviewed: plan.Before}); err != nil {
			return 0, err
		}
		ui.WriteStdout(plan.Harness + " is set up.")
	}
	return len(plans), nil
}

func harnessSetup(m *Matches) int {
	only := m.Optional("harness")
	return runUserCommand(func(client *api.Client, _ api.PingResult, _ string) error {
		ui := TerminalUI{}
		count, err := setupHarnesses(client, ui, only)
		if err != nil {
			return err
		}
		if count == 0 {
			subject := "Every installed harness"
			if only != nil {
				subject = *only
			}
			ui.WriteStdout(subject + " needs no setup.")
		}
		return nil
	})
}
