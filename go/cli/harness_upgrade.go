package cli

import (
	"errors"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

type harnessUpgradeRow struct {
	ID       string   `json:"id"`
	State    string   `json:"state"`
	Method   *string  `json:"method"`
	Path     *string  `json:"path"`
	Command  []string `json:"command"`
	Before   *string  `json:"before"`
	After    *string  `json:"after"`
	ExitCode *int     `json:"exitCode,omitempty"`
	Sessions int      `json:"sessions"`
	Fix      string   `json:"fix,omitempty"`
}

type harnessUpgradeReport struct {
	OK        bool                `json:"ok"`
	Harnesses []harnessUpgradeRow `json:"harnesses"`
}

type upgradeStep struct {
	Argv []string
	Env  []string
	Dir  string
}

type upgradeRunner func(step upgradeStep) (int, error)

type harnessUpgrader struct {
	client *api.Client
	run    upgradeRunner
	say    func(string)
}

func runHarnessUpgrader(step upgradeStep, stdoutToStderr bool) (int, error) {
	command := exec.Command(step.Argv[0], step.Argv[1:]...)
	command.Env = append(os.Environ(), step.Env...)
	command.Dir = step.Dir
	var stdout io.Writer = os.Stdout
	if stdoutToStderr {
		stdout = os.Stderr
	}
	command.Stdin, command.Stdout, command.Stderr = os.Stdin, stdout, os.Stderr
	err := command.Run()
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return childExitCode(exitErr), nil
	}
	if err != nil {
		return 0, errors.New(childSpawnFailure(err))
	}
	return 0, nil
}

func harnessGetPath(harness string) string {
	return strings.ReplaceAll(api.EndpointHarnessGet.Path, "{harness}", sock.EncodeURIComponent(harness))
}

func liveSessionsByHarness(client *api.Client) (map[string]int, error) {
	var page api.SessionListResponse
	all := api.SessionListQueryAllProjectsTrue
	if err := client.GetJSONQuery(api.EndpointSessionList.Path, api.SessionListQuery{AllProjects: &all, Limit: new("500")}, &page); err != nil {
		return nil, err
	}
	counts := map[string]int{}
	for _, session := range page.Data {
		if session.State == api.SessionStateRunning || session.State == api.SessionStateOpen {
			counts[session.Harness]++
		}
	}
	return counts, nil
}

func upgradeMethodName(method api.HarnessUpgradeMethod, id string) string {
	switch method {
	case api.HarnessUpgradeMethodSelf:
		return id + "'s own installer"
	case api.HarnessUpgradeMethodBrew:
		return "Homebrew"
	}
	return string(method)
}

func shownStep(plan api.HarnessUpgradePlanRun) []string {
	var shown []string
	for _, env := range plan.Env {
		shown = append(shown, env.Name+"="+env.Value)
	}
	return append(shown, plan.Argv...)
}

func shownCommand(plan api.HarnessUpgradePlanRun) string {
	var words []string
	for _, env := range plan.Env {
		words = append(words, env.Name+"="+update.ShellQuote(env.Value))
	}
	for _, arg := range plan.Argv {
		words = append(words, update.ShellQuote(arg))
	}
	return strings.Join(words, " ")
}

func versionText(version *string) string {
	if version == nil {
		return "an unreadable version"
	}
	return *version
}

func (u harnessUpgrader) upgrade(id string, sessions int) (harnessUpgradeRow, error) {
	var info api.HarnessInfo
	if err := u.client.GetJSON(harnessGetPath(id), &info); err != nil {
		return harnessUpgradeRow{}, err
	}
	row := harnessUpgradeRow{ID: id, Before: info.Version, Sessions: sessions}
	if info.Upgrade == nil {
		row.State, row.Fix = "missing", "install "+id+" so that "+info.Binary+" is on PATH"
		u.say(id + ": not installed. Fix: " + row.Fix)
		return row, nil
	}
	if unknown := info.Upgrade.Unknown; unknown != nil {
		row.State, row.Method, row.Path, row.Fix = "manual", new("unknown"), &unknown.Path, unknown.Fix
		why := "vibest cannot tell how " + unknown.Path + " was installed, so it ran nothing. Fix: " + unknown.Fix
		if outdated := info.Status.Outdated; outdated != nil && outdated.Message == unknown.Fix {
			why = unknown.Fix
		}
		u.say(id + ": not upgraded: " + why)
		return row, nil
	}
	plan := *info.Upgrade.Run
	row.Method, row.Path, row.Command = new(string(plan.Method)), &plan.Path, shownStep(plan)
	u.say(id + " " + versionText(info.Version) + " at " + plan.Path + ", installed by " + upgradeMethodName(plan.Method, id))
	u.say("Running: " + shownCommand(plan))
	env := make([]string, len(plan.Env))
	for i, pair := range plan.Env {
		env[i] = pair.Name + "=" + pair.Value
	}
	code, err := u.run(upgradeStep{Argv: plan.Argv, Env: env, Dir: plan.Directory})
	again := "run vibest harness upgrade " + id + " again"
	if err != nil {
		row.State, row.Fix = "failed", "fix that, then "+again
		u.say(id + ": failed: " + plan.Argv[0] + " did not start: " + err.Error() + ". Fix: " + row.Fix)
		return row, nil
	}
	if code != 0 {
		row.State, row.ExitCode, row.Fix = "failed", &code, "fix what "+plan.Argv[0]+" said above, then "+again
		u.say(id + ": failed: " + plan.Argv[0] + " exited " + strconv.Itoa(code) + "; what it said is above. Fix: " + row.Fix)
		return row, nil
	}
	var after api.HarnessInfo
	if err := u.client.GetJSON(harnessGetPath(id), &after); err != nil {
		return harnessUpgradeRow{}, err
	}
	row.After = after.Version
	if after.Upgrade != nil {
		if path := upgradePath(*after.Upgrade); path != plan.Path {
			row.Path = &path
		}
	}
	if outdated := after.Status.Outdated; outdated != nil {
		row.State, row.Fix = "failed", outdated.Message
		u.say(id + ": failed: " + outdated.Message)
		return row, nil
	}
	if after.Version == nil {
		row.State, row.Fix = "failed", "fix what "+plan.Argv[0]+" said above, then "+again
		if tooOld := info.Status.Outdated; tooOld != nil {
			row.Fix = tooOld.Message
		}
		u.say(id + ": failed: " + plan.Argv[0] + " left " + versionText(nil) + ". Fix: " + row.Fix)
		return row, nil
	}
	if versionText(row.After) == versionText(row.Before) {
		row.State = "current"
		u.say(id + ": already " + versionText(row.After))
		return row, nil
	}
	row.State = "upgraded"
	moved := ""
	if *row.Path != plan.Path {
		moved = "; vibestd now runs " + *row.Path
	}
	u.say(id + " upgraded: " + versionText(row.Before) + " → " + versionText(row.After) + moved)
	if sessions > 0 {
		u.say(sessionsKeepTheirVersion(id, sessions) + "; sessions started from now on run " + versionText(row.After) + ".")
	}
	return row, nil
}

func sessionsKeepTheirVersion(id string, count int) string {
	if count == 1 {
		return "1 " + id + " session that is running keeps the version it started with until it ends"
	}
	return strconv.Itoa(count) + " " + id + " sessions that are running keep the version they started with until they end"
}

func upgradePath(plan api.HarnessUpgradePlan) string {
	if plan.Run != nil {
		return plan.Run.Path
	}
	return plan.Unknown.Path
}

func upgradeHarnesses(client *api.Client, only *string, u harnessUpgrader) (harnessUpgradeReport, error) {
	report := harnessUpgradeReport{OK: true, Harnesses: []harnessUpgradeRow{}}
	ids, err := installedHarnesses(client, only)
	if err != nil {
		return report, err
	}
	sessions, err := liveSessionsByHarness(client)
	if err != nil {
		return report, err
	}
	u.client = client
	for _, id := range ids {
		row, err := u.upgrade(id, sessions[id])
		if err != nil {
			return report, err
		}
		report.Harnesses = append(report.Harnesses, row)
		report.OK = report.OK && (row.State == "upgraded" || row.State == "current")
	}
	return report, nil
}

func (r harnessUpgradeReport) verdict() string {
	if len(r.Harnesses) == 0 {
		return "No harness is installed; nothing to upgrade."
	}
	counts := map[string]int{}
	for _, row := range r.Harnesses {
		counts[row.State]++
	}
	notUpgraded := len(r.Harnesses) - counts["upgraded"] - counts["current"]
	return strconv.Itoa(counts["upgraded"]) + " upgraded, " + strconv.Itoa(counts["current"]) + " already current, " + strconv.Itoa(notUpgraded) + " not upgraded"
}

func (r harnessUpgradeReport) notUpgraded() []string {
	var ids []string
	for _, row := range r.Harnesses {
		if row.State != "upgraded" && row.State != "current" {
			ids = append(ids, row.ID)
		}
	}
	return ids
}

func harnessUpgrade(m *Matches) int {
	only := m.Optional("harness")
	asJSON := m.Flag("json")
	u := harnessUpgrader{run: func(step upgradeStep) (int, error) { return runHarnessUpgrader(step, asJSON) }, say: WriteStdoutLine}
	if asJSON {
		u.say = func(string) {}
	}
	var report harnessUpgradeReport
	code := runUserCommand(func(client *api.Client, _ api.PingResult, _ string) error {
		var err error
		report, err = upgradeHarnesses(client, only, u)
		return err
	})
	if code != 0 {
		return code
	}
	if asJSON {
		writeJSONLine(report)
	} else if only == nil {
		WriteStdoutLine(report.verdict())
	}
	if report.OK {
		return 0
	}
	return exitWith(errors.New("not upgraded: " + strings.Join(report.notUpgraded(), ", ")))
}
