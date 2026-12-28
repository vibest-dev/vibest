package cli

import (
	"errors"
	"math"
	"os"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const (
	doctorQueryTimeout = 120 * time.Second
	requestRows        = 10
)

func doctorCommand() *Command {
	return &Command{
		Name:      "doctor",
		About:     "Check that vibest can work here",
		LongAbout: "Check that vibest can work here: vibestd, your defaults, the harnesses, the runtimes agents run in, agent definitions and plugins. One fact per line; a problem carries its Fix on the same line, and the last line is the verdict. Exits 1 when there is at least one issue, 0 otherwise. Starts vibestd when it is not running",
		Args: []*Arg{
			{ID: "json", Long: "json", Help: "Print the report as one JSON object instead of text", Action: SetTrue},
			{ID: "verbose", Long: "verbose", Help: "Also print every runtime check and the requests vibestd answered since it started", Action: SetTrue},
		},
		Run:     doctorRun,
		Returns: []string{"Doctor"},
		Prints:  "plain text without --json: one fact per line in a few sections, each problem with its Fix on the same line, and the verdict alone on the last line",
	}
}

type doctorVibestd struct {
	State   string  `json:"state"`
	Version string  `json:"version,omitempty"`
	Pid     *uint64 `json:"pid,omitempty"`
}

type doctorDefaults struct {
	Agent   *string `json:"agent"`
	Harness *string `json:"harness"`
	Runtime *string `json:"runtime"`
}

type doctorHarness struct {
	ID           string `json:"id"`
	State        string `json:"state"`
	Models       *int   `json:"models,omitempty"`
	DefaultModel string `json:"defaultModel,omitempty"`
	Fix          string `json:"fix,omitempty"`
}

type doctorHook struct {
	Harness string `json:"harness"`
	State   string `json:"state"`
}

type doctorRuntime struct {
	ID       string       `json:"id"`
	Version  string       `json:"version,omitempty"`
	State    string       `json:"state"`
	Optional bool         `json:"optional"`
	Fix      string       `json:"fix,omitempty"`
	Hooks    []doctorHook `json:"hooks,omitempty"`
}

type doctorPlugins struct {
	Yours   []string `json:"yours"`
	Builtin int      `json:"builtin"`
}

type doctorIssue struct {
	Subject string `json:"subject"`
	Message string `json:"message"`
	Fix     string `json:"fix"`
}

type doctorReport struct {
	OK        bool            `json:"ok"`
	Version   string          `json:"version"`
	Vibestd   doctorVibestd   `json:"vibestd"`
	Defaults  doctorDefaults  `json:"defaults"`
	Harnesses []doctorHarness `json:"harnesses"`
	Runtimes  []doctorRuntime `json:"runtimes"`
	Agents    []string        `json:"agents"`
	Plugins   doctorPlugins   `json:"plugins"`
	Issues    []doctorIssue   `json:"issues"`

	home         string
	config       string
	vibestdLine  string
	notes        []string
	harnessLines []string
	runtimeLines []string
	bottom       []string
	requests     []string
	summaries    []string
}

func newDoctorReport(home string) *doctorReport {
	defaults := savedDefaults(home)
	return &doctorReport{
		Version:   Version,
		Defaults:  doctorDefaults{Agent: settingOrNil(defaults.DefaultVibestAgent), Harness: settingOrNil(defaults.DefaultVibestHarness), Runtime: settingOrNil(defaults.DefaultVibestRuntime)},
		Harnesses: []doctorHarness{},
		Runtimes:  []doctorRuntime{},
		Agents:    []string{},
		Plugins:   doctorPlugins{Yours: []string{}},
		Issues:    []doctorIssue{},
		home:      home,
		config:    pathJoin(home, "vibest.json"),
	}
}

func settingOrNil(value *string) *string {
	if text, ok := setting(value); ok {
		return &text
	}
	return nil
}

func (r *doctorReport) problem(summary string, issues ...doctorIssue) {
	r.Issues = append(r.Issues, issues...)
	if !slices.Contains(r.summaries, summary) {
		r.summaries = append(r.summaries, summary)
	}
}

func withFix(text, fix string) string {
	if fix == "" {
		return text
	}
	return strings.TrimSuffix(text, ".") + ". Fix: " + fix
}

func plural(count int, word, many string) string {
	if count == 1 {
		return strconv.Itoa(count) + " " + word
	}
	return strconv.Itoa(count) + " " + many
}

func formatNumber(value float64) string {
	if !math.IsInf(value, 0) && !math.IsNaN(value) && value == math.Trunc(value) {
		return strconv.FormatInt(int64(value), 10)
	}
	return strconv.FormatFloat(value, 'f', -1, 64)
}

func pidSuffix(ping api.PingResult) string {
	if pid, ok := pingPid(ping); ok {
		return " (pid " + strconv.FormatUint(pid, 10) + ")"
	}
	return ""
}

func startErrorMessage(err error) string {
	if apiErr, ok := asAPIError(err); ok && apiErr.Kind == api.ErrServerUnavailable {
		return apiErr.Message
	}
	return err.Error()
}

func talksProtocol(ping api.PingResult) bool {
	protocol, ok := pingProtocol(ping)
	return ok && protocol == sock.ProtocolNumber()
}

func testBuiltinsNote(dirs string) []string {
	if dirs == "" {
		return nil
	}
	return []string{"Note: VIBEST_TEST_BUILTINS is set (test tooling only): plugins under " + dirs + " load with the built-in plugin context"}
}

func (r *doctorReport) checkInstalls(installs []update.Finding) {
	for _, install := range installs {
		r.notes = append(r.notes, "Install: "+withFix(install.Text, install.Fix))
		if install.Mark == update.MarkProblem {
			r.problem("another vibest on PATH", doctorIssue{Subject: "install", Message: install.Text, Fix: install.Fix})
		}
	}
}

func (r *doctorReport) checkServer(home string, client *api.Client) *api.PingResult {
	started := false
	var ping *api.PingResult
	if info, err := client.Ping(); err == nil {
		ping = &info
	} else {
		info, err := ensureServer(socketPath())
		if err != nil {
			message := "not running and did not start: " + startErrorMessage(err)
			fix := "see " + home + "/vibestd.log"
			r.Vibestd = doctorVibestd{State: "not running"}
			r.vibestdLine = withFix(message, fix)
			r.problem("vibestd is not running", doctorIssue{Subject: "vibestd", Message: message, Fix: fix})
			return nil
		}
		ping, started = &info, true
	}
	r.Vibestd = doctorVibestd{State: "running", Version: ping.Version}
	if pid, ok := pingPid(*ping); ok {
		r.Vibestd.Pid = &pid
	}
	running := "running " + ping.Version + pidSuffix(*ping)
	if started {
		r.Vibestd.State = "started"
		running = "started, " + running
	}
	if !talksProtocol(*ping) {
		if err := client.GetJSON(api.EndpointHarnessList.Path, new(api.HarnessListResponse)); err != nil {
			refusal, fix := firstLineAndNext(apiErrorLine(err))
			message := running + ", which refuses this vibest " + Version + ", so nothing else is checked: " + strings.TrimPrefix(refusal, "ProtocolRejected: ")
			r.Vibestd.State = "incompatible"
			r.vibestdLine = withFix(message, fix)
			r.problem("vibestd runs a build this vibest cannot talk to", doctorIssue{Subject: "vibestd", Message: message, Fix: fix})
			return ping
		}
	}
	r.vibestdLine = running
	if ping.Version != Version {
		r.vibestdLine += " · this vibest is " + Version + "; to run it instead: vibest server restart"
	}
	return ping
}

type harnessCheck struct {
	info     doctorHarness
	text     string
	problem  string
	optional string
}

func firstLineAndNext(text string) (string, string) {
	line, rest, _ := strings.Cut(text, "\n")
	for _, next := range strings.Split(rest, "\n") {
		if _, action, ok := strings.Cut(next, ": "); ok && strings.HasPrefix(next, "Next") {
			return line, action
		}
	}
	return line, ""
}

func signedOut(text string) bool {
	lower := strings.ToLower(text)
	return slices.ContainsFunc([]string{"sign in", "signed in", "log in", "logged in"}, func(phrase string) bool { return strings.Contains(lower, phrase) })
}

func signInFix(id, goos string) string {
	fix := "run " + id + " once and sign in"
	if goos != "darwin" {
		return fix
	}
	return fix + "; if " + id + " already works in a terminal on this Mac's desktop, run vibest server restart in that terminal: a vibestd started over ssh may not see that sign-in"
}

func cannotList(id, message string) harnessCheck {
	text, fix := firstLineAndNext(plainHarnessProblem(id, message))
	if signedOut(text) {
		return harnessCheck{info: doctorHarness{ID: id, State: "failed", Fix: signInFix(id, runtime.GOOS)}, text: "not signed in", problem: "not signed in"}
	}
	if fix == "" {
		fix = "run " + id + " once and check that it starts"
	}
	return harnessCheck{info: doctorHarness{ID: id, State: "failed", Fix: fix}, text: text, problem: "cannot list its models"}
}

func checkHarness(client *api.Client, row api.HarnessInfo, log string) harnessCheck {
	id := row.HarnessId
	failed := func(state, text, problem, fix string) harnessCheck {
		return harnessCheck{info: doctorHarness{ID: id, State: state, Fix: fix}, text: plainHarnessProblem(id, text), problem: problem}
	}
	status := row.Status
	switch {
	case status.Available != nil && row.Listing.Failed != nil:
		return cannotList(id, row.Listing.Failed.Message)
	case status.Available != nil:
		listed, err := modelsOf(client, id, nil)
		if err != nil {
			return cannotList(id, err.Error())
		}
		info := doctorHarness{ID: id, State: "ready", Models: new(len(listed.Data))}
		text := plural(len(listed.Data), "model", "models")
		for _, model := range listed.Data {
			if model.Default {
				info.DefaultModel = model.ModelId
				text += ", default " + model.ModelId
				break
			}
		}
		return harnessCheck{info: info, text: "ready (" + text + ")"}
	case status.Outdated != nil:
		if fix, broken := strings.CutPrefix(status.Outdated.Message, id+" does not start. "); broken {
			check := failed("outdated", "does not start", "does not start", fix)
			check.optional = withFix("does not start (optional)", fix)
			return check
		}
		outdated := failed("outdated", status.Outdated.Message, "is outdated", strings.Join(status.Outdated.Update, " "))
		outdated.optional = withFix(id+" "+versionText(row.Version)+" is too old (optional)", outdated.info.Fix)
		return outdated
	case status.Missing != nil:
		missing := failed("missing", "not installed", "is not installed", installHarnessFix(id, row.Binary))
		missing.optional = "not installed (optional)"
		return missing
	case status.Setup != nil:
		return failed("setup", status.Setup.Message, "needs setup", strings.Join(status.Setup.Setup, " "))
	}
	return failed("plugin", status.Plugin.Message, "has a plugin problem", "see "+log)
}

func orFix(fix, fallback string) string {
	if fix == "" {
		return fallback
	}
	return fix
}

func (r *doctorReport) checkHarnesses(client *api.Client, ping *api.PingResult, talks bool) []string {
	usable := []string{}
	if !talks {
		why := "is not running"
		if ping != nil {
			protocol := "undefined"
			if value, ok := pingProtocol(*ping); ok {
				protocol = strconv.FormatUint(uint64(value), 10)
			}
			why = "speaks protocol " + protocol
		}
		r.harnessLines = []string{"- not checked: vibestd " + why}
		return usable
	}
	var rows api.HarnessListResponse
	err := client.GetJSON(api.EndpointHarnessList.Path, &rows)
	if err == nil {
		rows, err = listAfterReadingLoginPathAgain(client, rows)
	}
	if err != nil {
		r.unanswered(&r.harnessLines, "- ", "harnesses", "vibestd did not answer the harness list")
		return usable
	}
	for _, row := range rows.Data {
		if row.Status.Available != nil {
			usable = append(usable, row.HarnessId)
		}
	}
	checked := make([]harnessCheck, len(rows.Data))
	var group sync.WaitGroup
	for i, row := range rows.Data {
		group.Go(func() { checked[i] = checkHarness(client, row, r.log()) })
	}
	group.Wait()
	anyReady := slices.ContainsFunc(checked, func(harness harnessCheck) bool { return harness.info.State == "ready" })
	isDefault := func(harness harnessCheck) bool {
		return r.Defaults.Harness != nil && *r.Defaults.Harness == harness.info.ID
	}
	anyChosen := slices.ContainsFunc(checked, func(harness harnessCheck) bool { return harness.info.State != "missing" || isDefault(harness) })
	for _, harness := range checked {
		r.Harnesses = append(r.Harnesses, harness.info)
		enough := anyReady || anyChosen && harness.info.State == "missing"
		if enough && !isDefault(harness) && harness.optional != "" {
			r.harnessLines = append(r.harnessLines, "- "+harness.info.ID+": "+harness.optional)
			continue
		}
		r.harnessLines = append(r.harnessLines, "- "+harness.info.ID+": "+withFix(harness.text, harness.info.Fix))
		if anyChosen && harness.problem != "" {
			r.problem(harness.info.ID+" "+harness.problem, doctorIssue{Subject: harness.info.ID, Message: harness.text, Fix: harness.info.Fix})
		}
	}
	if len(checked) > 0 && !anyChosen {
		r.problem("no coding agent is installed (one is enough)", doctorIssue{Subject: "harnesses", Message: "no coding agent is installed", Fix: "install one of them"})
	}
	return usable
}

func (r *doctorReport) unanswered(lines *[]string, prefix, subject, message string) {
	message = "not checked: " + message
	*lines = append(*lines, prefix+withFix(message, "vibest server restart"))
	r.problem(subject+" not checked", doctorIssue{Subject: subject, Message: message, Fix: "vibest server restart"})
}

func (r *doctorReport) log() string {
	return pathJoin(r.home, "vibestd.log")
}

type doctorReplies struct {
	runtimes    *api.ExperimentalRuntimeDoctorResponse
	concurrency *api.ExperimentalServerConcurrencyResponse
	agents      *api.AgentListResponse
	plugins     *api.PluginListResponse
	mcp         *api.McpListResponse
	codemode    *api.ExperimentalCodemodeDeclarationsResponse
	requests    *api.ExperimentalServerRequestsResponse
}

func fetched[T any](fetch func(*T) error) *T {
	var value T
	if fetch(&value) != nil {
		return nil
	}
	return &value
}

func queryServer(client *api.Client, usable []string, verbose bool) doctorReplies {
	var replies doctorReplies
	var group sync.WaitGroup
	group.Go(func() {
		replies.runtimes = fetched(func(out *api.ExperimentalRuntimeDoctorResponse) error {
			return client.PostJSON(api.EndpointExperimentalRuntimeDoctor.Path, api.ExperimentalRuntimeDoctorRequest{Harnesses: usable}, out)
		})
	})
	group.Go(func() {
		replies.concurrency = fetched(func(out *api.ExperimentalServerConcurrencyResponse) error {
			return client.GetJSON(api.EndpointExperimentalServerConcurrency.Path, out)
		})
	})
	group.Go(func() {
		replies.agents = fetched(func(out *api.AgentListResponse) error {
			return client.GetJSON(api.EndpointAgentList.Path, out)
		})
	})
	group.Go(func() {
		replies.plugins = fetched(func(out *api.PluginListResponse) error {
			return client.GetJSON(api.EndpointPluginList.Path, out)
		})
	})
	group.Go(func() {
		replies.mcp = fetched(func(out *api.McpListResponse) error {
			return client.GetJSON(api.EndpointMcpList.Path, out)
		})
	})
	group.Go(func() {
		replies.codemode = fetched(func(out *api.ExperimentalCodemodeDeclarationsResponse) error {
			return client.WithHeaders(api.UserHeaders(nil)).GetJSONQuery(api.EndpointExperimentalCodemodeDeclarations.Path, api.ExperimentalCodemodeDeclarationsQuery{Server: new("vibest")}, out)
		})
	})
	if verbose {
		group.Go(func() {
			replies.requests = fetched(func(out *api.ExperimentalServerRequestsResponse) error {
				return client.GetJSON(api.EndpointExperimentalServerRequests.Path, out)
			})
		})
	}
	group.Wait()
	return replies
}

func runtimeIsHealthy(row api.RuntimeCheck) bool {
	if row.Status != "online" {
		return false
	}
	for _, check := range row.Checks {
		if !check.Ok {
			return false
		}
	}
	return true
}

func hookState(check api.RuntimeCheckChecksItem) string {
	_, after, found := strings.Cut(check.Message, ", hook ")
	state, _, _ := strings.Cut(after, ";")
	switch {
	case found && state != "":
		return state
	case check.Ok:
		return "current"
	}
	return "not current"
}

func hooksText(hooks []doctorHook) string {
	var current, others []string
	for _, hook := range hooks {
		if strings.HasPrefix(hook.State, "current") {
			current = append(current, hook.Harness)
		} else {
			others = append(others, hook.Harness+" "+hook.State)
		}
	}
	var parts []string
	if len(current) > 0 {
		parts = append(parts, strings.Join(current, ", ")+" current")
	}
	if len(others) > 0 {
		parts = append(parts, strings.Join(others, ", "))
	}
	return "state hooks: " + strings.Join(parts, "; ")
}

func joinedOr(items []string) string {
	if len(items) < 2 {
		return strings.Join(items, "")
	}
	return strings.Join(items[:len(items)-1], ", ") + " or " + items[len(items)-1]
}

func joinedFixes(checks []api.RuntimeCheckChecksItem) string {
	var fixes []string
	for _, check := range checks {
		if check.Fix != nil && *check.Fix != "" && !slices.Contains(fixes, *check.Fix) {
			fixes = append(fixes, *check.Fix)
		}
	}
	return strings.Join(fixes, " && ")
}

func checkSubject(check api.RuntimeCheckChecksItem) string {
	if check.Subject == nil {
		return ""
	}
	return *check.Subject
}

func (r *doctorReport) checkRuntimes(rows *api.ExperimentalRuntimeDoctorResponse, verbose bool) {
	switch {
	case rows == nil:
		r.unanswered(&r.runtimeLines, "- ", "runtimes", "vibestd did not list its runtimes")
		return
	case len(rows.Data) == 0:
		message := "none loaded; agents have nowhere to run"
		fix := "remove -vibest.runtime-herdr-core from plugins in " + r.config
		r.runtimeLines = append(r.runtimeLines, "- "+withFix(message, fix))
		r.problem("no runtime loaded", doctorIssue{Subject: "runtimes", Message: message, Fix: fix})
		return
	}
	anyHealthy := slices.ContainsFunc(rows.Data, runtimeIsHealthy)
	for _, row := range rows.Data {
		r.checkRuntime(row, anyHealthy, verbose)
	}
}

func hookMissing(state string) bool {
	return state == "not installed" || state == "missing"
}

func (r *doctorReport) checkRuntime(row api.RuntimeCheck, anyHealthy, verbose bool) {
	name, version, _ := strings.Cut(row.Name, " ")
	info := doctorRuntime{ID: row.Runtime, Version: version, State: row.Status}
	var failing []api.RuntimeCheckChecksItem
	var failingHooks, missingHooks []string
	for _, check := range row.Checks {
		subject := checkSubject(check)
		state := ""
		if subject != "" {
			state = hookState(check)
			info.Hooks = append(info.Hooks, doctorHook{Harness: subject, State: state})
		}
		if !check.Ok {
			failing = append(failing, check)
			if subject != "" {
				failingHooks = append(failingHooks, subject)
				if hookMissing(state) {
					missingHooks = append(missingHooks, subject)
				}
			}
		}
	}
	info.Fix = joinedFixes(failing)
	isDefault := r.Defaults.Runtime != nil && *r.Defaults.Runtime == row.Runtime
	needed := isDefault || r.Defaults.Runtime == nil && row.Runtime == hcRuntime
	line := "- " + row.Name + ": "
	switch {
	case row.Status == "offline" && (anyHealthy || !needed):
		info.Optional = true
		info.Fix = ""
		line += "not running (optional)"
	case row.Status == "online" && anyHealthy && !isDefault && len(failing) > 0 && len(missingHooks) == len(failing):
		info.Optional = true
		info.Fix = ""
		line += "online (optional; state hooks not installed for " + strings.Join(missingHooks, ", ") + ")"
	case row.Status != "online":
		reasons := make([]string, len(failing))
		for i, check := range failing {
			reasons[i] = check.Message
		}
		reason := strings.Join(reasons, "; ")
		if reason == "" && row.Reason != nil {
			reason = *row.Reason
		}
		info.Fix = orFix(info.Fix, "update "+name+" or vibest so that they match; see "+r.log())
		message := row.Status
		if reason != "" {
			message += " (" + reason + ")"
		}
		line += withFix(message, info.Fix)
		r.problem(name+" "+row.Status, doctorIssue{Subject: name, Message: message, Fix: info.Fix})
	default:
		details := []string{"online"}
		if len(info.Hooks) > 0 {
			details = append(details, hooksText(info.Hooks))
		}
		for _, check := range failing {
			issue := doctorIssue{Subject: name, Message: check.Message, Fix: "see " + r.log()}
			if check.Fix != nil && *check.Fix != "" {
				issue.Fix = *check.Fix
			}
			if subject := checkSubject(check); subject != "" {
				issue.Message = subject + ": " + check.Message
				r.Issues = append(r.Issues, issue)
				continue
			}
			details = append(details, strings.TrimSuffix(check.Message, "."))
			r.problem(name+": "+strings.TrimSuffix(check.Message, "."), issue)
		}
		if len(failingHooks) > 0 {
			r.problem(name + " cannot see " + joinedOr(failingHooks))
		}
		if len(failing) > 0 {
			info.Fix = orFix(info.Fix, "see "+r.log())
		}
		line += withFix(strings.Join(details, " · "), info.Fix)
	}
	r.Runtimes = append(r.Runtimes, info)
	r.runtimeLines = append(r.runtimeLines, line)
	if verbose {
		for _, check := range row.Checks {
			mark := "✘ "
			if check.Ok {
				mark = "✔ "
			}
			text := check.Message
			if subject := checkSubject(check); subject != "" {
				text = subject + ": " + text
			}
			r.runtimeLines = append(r.runtimeLines, "    "+mark+text)
		}
	}
}

func (r *doctorReport) checkAgents(listing *api.AgentListResponse) {
	if listing == nil {
		r.unanswered(&r.bottom, "Agents: ", "agents", "vibestd did not list its agent definitions")
		return
	}
	for _, agent := range listing.Data {
		r.Agents = append(r.Agents, agent.AgentId)
	}
	r.bottom = append(r.bottom, "Agents: "+listOrNone(r.Agents))
	for _, invalid := range listing.Invalid {
		name := invalid.Source
		if invalid.AgentId != nil {
			name = *invalid.AgentId
		}
		fix := "fix or remove " + invalid.Source
		r.bottom = append(r.bottom, "- "+withFix(name+": "+invalid.Error, fix))
		r.problem("agent "+name+" is invalid", doctorIssue{Subject: name, Message: invalid.Error, Fix: fix})
	}
}

func listOrNone(items []string) string {
	if len(items) == 0 {
		return "none"
	}
	return strings.Join(items, ", ")
}

func pluginTrouble(plugin api.PluginPageDataItem) string {
	switch {
	case plugin.Status == api.PluginPageDataItemStatusFailed && plugin.Error != nil:
		return *plugin.Error
	case plugin.Status == api.PluginPageDataItemStatusFailed:
		return "failed"
	case plugin.Status == api.PluginPageDataItemStatusActive && plugin.Crashed > 0 && plugin.LastError != nil:
		return *plugin.LastError
	}
	return ""
}

func (r *doctorReport) checkPlugins(loaded *api.PluginListResponse) {
	if loaded == nil {
		r.unanswered(&r.bottom, "Plugins: ", "plugins", "vibestd did not list its plugins")
		return
	}
	var problems []string
	for _, plugin := range loaded.Data {
		switch {
		case strings.HasPrefix(plugin.Source, "builtin:"):
			r.Plugins.Builtin++
		case plugin.Status == api.PluginPageDataItemStatusActive:
			r.Plugins.Yours = append(r.Plugins.Yours, plugin.PluginId)
		}
		if trouble := pluginTrouble(plugin); trouble != "" {
			fix := "fix or remove " + plugin.Source
			problems = append(problems, "- "+withFix(plugin.PluginId+": "+trouble, fix))
			r.problem("plugin "+plugin.PluginId+" fails", doctorIssue{Subject: plugin.PluginId, Message: trouble, Fix: fix})
		}
	}
	for _, text := range loaded.Problems {
		fix := "edit " + r.config
		problems = append(problems, "- "+withFix(text, fix))
		r.problem("vibest.json has problems", doctorIssue{Subject: "vibest.json", Message: text, Fix: fix})
	}
	var named []string
	for _, id := range r.Plugins.Yours {
		named = append(named, id+" (yours)")
	}
	if r.Plugins.Builtin > 0 {
		named = append(named, strconv.Itoa(r.Plugins.Builtin)+" built-in")
	}
	r.bottom = append(r.bottom, "Plugins: "+listOrNone(named))
	r.bottom = append(r.bottom, problems...)
}

func (r *doctorReport) checkConcurrency(concurrency *api.ExperimentalServerConcurrencyResponse) {
	if concurrency == nil {
		r.unanswered(&r.bottom, "Concurrency: ", "concurrency", "vibestd did not answer the concurrency check")
		return
	}
	if concurrency.Max != nil {
		most := float64(*concurrency.Max)
		process := " live harness processes"
		if most == 1 {
			process = " live harness process"
		}
		r.bottom = append(r.bottom, "Concurrency: at most "+formatNumber(most)+process+" in this environment")
	}
	for _, text := range concurrency.Problems {
		fix := "fix the rule in " + r.config
		r.bottom = append(r.bottom, "Concurrency: "+withFix(text, fix))
		r.problem("a concurrency rule in vibest.json", doctorIssue{Subject: "concurrency", Message: text, Fix: fix})
	}
	for _, text := range concurrency.Unsupported {
		r.bottom = append(r.bottom, "Concurrency: "+text)
	}
}

func (r *doctorReport) checkConfigProblems(label, subject string, problems *[]string, unanswered, fix string) {
	if problems == nil {
		r.unanswered(&r.bottom, label+": ", subject, unanswered)
		return
	}
	for _, text := range *problems {
		r.bottom = append(r.bottom, label+": "+withFix(text, fix))
		r.problem(subject+" has problems", doctorIssue{Subject: subject, Message: text, Fix: fix})
	}
}

func (r *doctorReport) checkRequests(rows *api.ExperimentalServerRequestsResponse) {
	if rows == nil {
		r.unanswered(&r.requests, "", "requests", "vibestd did not list recent requests")
		return
	}
	for i, row := range rows.Data {
		if i == requestRows {
			break
		}
		count := formatNumber(float64(row.Count))
		r.requests = append(r.requests, strings.Repeat(" ", max(7-utf8.RuneCountInString(count), 0))+count+"  "+row.Method+" "+row.Route+" "+formatNumber(float64(row.Status)))
	}
}

func (r *doctorReport) checkReplies(home string, replies doctorReplies, verbose bool) {
	r.checkRuntimes(replies.runtimes, verbose)
	r.checkAgents(replies.agents)
	r.checkPlugins(replies.plugins)
	r.checkConcurrency(replies.concurrency)
	var mcp, codemode *[]string
	if replies.mcp != nil {
		mcp = &replies.mcp.Problems
	}
	if replies.codemode != nil {
		codemode = &replies.codemode.Problems
	}
	r.checkConfigProblems("MCP", "mcp.json", mcp, "vibestd did not list its MCP servers", "edit "+pathJoin(home, "mcp.json"))
	r.checkConfigProblems("CodeMode", "codemode.vibest", codemode, "vibestd did not answer the CodeMode check", "fix codemode.vibest in "+r.config)
	if verbose {
		r.checkRequests(replies.requests)
	}
}

func shownSetting(value *string) string {
	if value == nil {
		return "not set"
	}
	return *value
}

func shownRuntime(value *string) string {
	if value == nil {
		return "not set"
	}
	return runtimeName(*value)
}

func (r *doctorReport) verdict() string {
	if len(r.Issues) == 0 {
		return "✔ No issues found."
	}
	return "✘ " + plural(len(r.Issues), "issue", "issues") + ": " + strings.Join(r.summaries, "; ") + ". Run the Fix lines above."
}

func (r *doctorReport) render() string {
	lines := []string{
		"vibest doctor",
		"",
		"Version: " + r.Version,
		"vibestd: " + r.vibestdLine,
		"Config: " + configShown(r.home),
		"Default agent: " + shownSetting(r.Defaults.Agent) + " · Default harness: " + shownSetting(r.Defaults.Harness) + " · Default runtime: " + shownRuntime(r.Defaults.Runtime),
	}
	lines = append(lines, r.notes...)
	for _, section := range []struct {
		title string
		lines []string
	}{{"Harnesses", r.harnessLines}, {"Runtimes", r.runtimeLines}, {"", r.bottom}, {"Requests since vibestd started (most frequent)", r.requests}} {
		if len(section.lines) == 0 {
			continue
		}
		lines = append(lines, "")
		if section.title != "" {
			lines = append(lines, section.title)
		}
		lines = append(lines, section.lines...)
	}
	return strings.Join(append(lines, "", r.verdict()), "\n")
}

func doctorRun(m *Matches) int {
	home := homes.Vibest
	client := api.Unix(sock.SocketPathIn(home)).WithTimeout(doctorQueryTimeout)
	verbose := m.Flag("verbose")
	report := newDoctorReport(home)
	report.checkInstalls(update.ExtraVibests())
	ping := report.checkServer(home, client)
	report.notes = append(report.notes, testBuiltinsNote(os.Getenv("VIBEST_TEST_BUILTINS"))...)
	talks := ping != nil && talksProtocol(*ping)
	usable := report.checkHarnesses(client, ping, talks)
	if talks {
		report.checkReplies(home, queryServer(client, usable, verbose), verbose)
	}
	report.OK = len(report.Issues) == 0
	if m.Flag("json") {
		writeJSONLine(report)
	} else {
		WriteStdoutLine(report.render())
	}
	if report.OK {
		doctorUpdateNotice(client, ping)
		return 0
	}
	exitWith(errors.New("vibest doctor found " + plural(len(report.Issues), "issue", "issues")))
	doctorUpdateNotice(client, ping)
	return 1
}

func doctorUpdateNotice(client *api.Client, ping *api.PingResult) {
	if fresh, err := client.Ping(); err == nil {
		ping = &fresh
	}
	latest := ""
	if ping != nil && ping.Update != nil && ping.Update.Latest != nil {
		latest = *ping.Update.Latest
	}
	if line, ok := update.UpdateNoticeFromEnv(Version, latest); ok {
		notice(line)
	}
}

func stripLeadingTokenPhrase(text, phrase string) string {
	space := strings.IndexFunc(text, unicode.IsSpace)
	if space <= 0 {
		return text
	}
	if rest, ok := strings.CutPrefix(text[space:], phrase); ok {
		return rest
	}
	return text
}

func plainHarnessProblem(harness, text string) string {
	discovered := strings.TrimPrefix(text, harness+" model discovery failed: ")
	afterFirst := stripLeadingTokenPhrase(discovered, " gave no model list: ")
	reported := stripLeadingTokenPhrase(afterFirst, " did not list its models: ")
	if reported == "" {
		return text
	}
	return reported
}
