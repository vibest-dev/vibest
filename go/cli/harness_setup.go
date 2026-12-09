package cli

import (
	"errors"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
)

func showPlan(plan api.HarnessSetupPageDataItem, ui Ui) {
	verb, before := "changes", ""
	if plan.Before == nil {
		verb = "creates"
	} else {
		before = *plan.Before
	}
	lines := []string{
		plan.Harness + ": " + plan.Description + ".",
		"This " + verb + " " + plan.File + ":",
		"--- " + plan.File,
		"+++ " + plan.File,
	}
	ui.WriteStdout(strings.Join(append(lines, lineDiff(before, plan.After)...), "\n"))
}

func setupHarnesses(client *api.Client, ui Ui, only *string) (int, error) {
	var page api.HarnessSetupResponse
	if err := client.GetJSONQuery(api.EndpointHarnessSetup.Path, api.HarnessSetupQuery{Harness: only}, &page); err != nil {
		return 0, err
	}
	plans := page.Data
	if len(plans) > 0 && !ui.IsInteractive() {
		names := make([]string, len(plans))
		for i, plan := range plans {
			names[i] = plan.Harness
		}
		return 0, errors.New(launchFailed("setting up " + strings.Join(names, ", ") + " changes a file outside vibest and asks first: run vibest harness setup on an interactive terminal"))
	}
	for _, plan := range plans {
		showPlan(plan, ui)
		if !ui.AskConfirm("Apply this change to "+plan.File+"?", false) {
			ui.WriteStdout(plan.File + " is unchanged; " + plan.Harness + " stays unavailable until you run vibest harness setup " + plan.Harness + ".")
			continue
		}
		if err := client.PostNoContent(api.EndpointHarnessInstall.Path, api.HarnessInstallRequest{Harness: plan.Harness, Reviewed: plan.Before}); err != nil {
			return 0, err
		}
		ui.WriteStdout(plan.Harness + " is set up.")
	}
	return len(plans), nil
}

func harnessSetup(m *Matches) int {
	only := m.Optional("harness")
	return runUserCommand("harness setup", func(client *api.Client, _ api.PingResult, _ string) error {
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
