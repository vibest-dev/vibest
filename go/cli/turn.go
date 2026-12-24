package cli

import (
	"encoding/json"
	"strconv"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
)

func restorePlan(plan api.TurnRestore) string {
	title := "Return the files of " + plan.SessionId + " in " + plan.Directory + " to before going back:"
	if plan.ExecutionId != nil {
		title = "Go back to before turn " + strconv.FormatInt(int64(*plan.ExecutionId), 10) + " of " + plan.SessionId + " in " + plan.Directory + ":"
	}
	lines := []string{title}
	for _, change := range plan.Files {
		verb, note := "write ", ""
		if change.Status == api.TurnRestoreFileStatusDeleted {
			verb = "remove"
		}
		if change.Outside {
			note = " (changed outside its turns)"
		}
		lines = append(lines, "  "+verb+" "+change.File+note)
	}
	for _, file := range plan.Left {
		lines = append(lines, "  left as it is: "+file)
	}
	if plan.Older != nil {
		lines = append(lines, "vibest turn restore will not bring these back (Git keeps them in "+plan.Older.Ref+"):")
		for _, file := range plan.Older.Files {
			lines = append(lines, "  "+file)
		}
	}
	return strings.Join(lines, "\n")
}

func confirmRestore(plan api.TurnRestore, ui Ui) bool {
	ui.WriteStdout(restorePlan(plan))
	if ui.AskConfirm("Change these files?", true) {
		return true
	}
	ui.WriteStdout("No file was changed.")
	return false
}

func turnRestore(endpoint *Endpoint, m *Matches, ui Ui) int {
	request, caller, got, ok := endpointAnswer(endpoint, m)
	if !ok {
		return 1
	}
	var plan api.TurnRestore
	if err := json.Unmarshal(got.data, &plan); err != nil {
		return exitText(malformedResponse)
	}
	if m.Flag("yes") || len(plan.Files) == 0 {
		return printEndpoint(endpoint, request, m, got)
	}
	if !ui.IsInteractive() {
		printEndpoint(endpoint, request, m, got)
		return exitText(guidance("NotConfirmed", "no file was changed", "Pass --yes to change these files.", "user"))
	}
	if !confirmRestore(plan, ui) {
		return 0
	}
	request.body.Set("yes", true)
	if got, ok = endpointCall(endpoint, request, caller); !ok {
		return 1
	}
	return printEndpoint(endpoint, request, m, got)
}
