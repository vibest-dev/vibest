package cli

import (
	"math"
	"os"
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
		LongAbout: "Check that vibest can work here: the harnesses, vibestd, the runtimes agents run in, and plugins. Each problem says how to fix it. Starts vibestd when it is not running",
		Run:       doctorRun,
		Prints:    "plain text: a report of the client, vibestd, runtimes, harnesses, plugins and recent requests",
	}
}

type doctorSection struct {
	Title    string
	Findings []update.Finding
}

func doctorNote(text string) update.Finding {
	return update.Finding{Mark: update.MarkNote, Text: text}
}

func testBuiltinsFindings(dirs string) []update.Finding {
	if dirs == "" {
		return nil
	}
	return []update.Finding{doctorNote("VIBEST_TEST_BUILTINS is set (test tooling only): plugins under " + dirs + " load with the built-in plugin context")}
}

func doctorProblem(text, fix string) update.Finding {
	return update.Finding{Mark: update.MarkProblem, Text: text, Fix: fix}
}

func unanswered(what string) update.Finding {
	return doctorProblem("not checked: "+what, "")
}

func doctorOK(text string) update.Finding {
	return update.Finding{Mark: update.MarkOK, Text: text}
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

func checkServer(home string, client *api.Client) ([]update.Finding, *api.PingResult) {
	var findings []update.Finding
	var ping *api.PingResult
	if info, err := client.Ping(); err == nil {
		ping = &info
	} else {
		options, err := api.ServerOptionsFor(homes.Vibest)
		var started api.PingResult
		if err == nil {
			started, err = api.EnsureServer(options)
		}
		if err == nil {
			ping = &started
			findings = append(findings, doctorNote("was not running; started it"))
		} else {
			findings = append(findings, doctorProblem("not running and did not start: "+startErrorMessage(err), "see "+home+"/vibestd.log"))
		}
	}
	if ping == nil {
		return findings, nil
	}
	suffix := pidSuffix(*ping)
	if !talksProtocol(*ping) {
		findings = append(findings, doctorProblem("running "+ping.Version+suffix+", a build this vibest "+Version+" cannot talk to; runtimes and plugins are not checked", "vibest server restart"))
		return findings, ping
	}
	findings = append(findings, doctorOK("running "+ping.Version+suffix))
	if ping.Version != Version {
		findings = append(findings, doctorNote("this vibest is "+Version+"; to run it instead: vibest server restart"))
	}
	return findings, ping
}

func requestFindings(rows api.ExperimentalServerRequestsResponse) []update.Finding {
	var findings []update.Finding
	for i, row := range rows.Data {
		if i == requestRows {
			break
		}
		count := formatNumber(float64(row.Count))
		findings = append(findings, doctorNote(strings.Repeat(" ", max(7-utf8.RuneCountInString(count), 0))+count+"  "+row.Method+" "+row.Route+" "+formatNumber(float64(row.Status))))
	}
	return findings
}

func pluginFindings(loaded *api.PluginListResponse, configPath string) []update.Finding {
	if loaded == nil {
		return []update.Finding{unanswered("vibestd did not list its plugins")}
	}
	var findings []update.Finding
	var active []string
	for _, plugin := range loaded.Data {
		if plugin.Status == api.PluginPageDataItemStatusActive {
			active = append(active, plugin.PluginId)
		}
	}
	if len(active) > 0 {
		findings = append(findings, doctorOK("active: "+strings.Join(active, ", ")))
	}
	for _, plugin := range loaded.Data {
		if plugin.Status == api.PluginPageDataItemStatusActive && plugin.Crashed > 0 && plugin.LastError != nil {
			findings = append(findings, doctorProblem(plugin.PluginId+": "+*plugin.LastError, "fix or remove "+plugin.Source))
		}
		if plugin.Status != api.PluginPageDataItemStatusFailed {
			continue
		}
		reason := "failed"
		if plugin.Error != nil {
			reason = *plugin.Error
		}
		findings = append(findings, doctorProblem(plugin.PluginId+": "+reason, "fix or remove "+plugin.Source))
	}
	for _, text := range loaded.Problems {
		findings = append(findings, doctorProblem(text, "edit "+configPath))
	}
	return findings
}

func harnessFinding(client *api.Client, row api.HarnessInfo, width int) update.Finding {
	failed := func(text, fix string) update.Finding {
		return doctorProblem(padRight(row.HarnessId, width)+"  "+text, fix)
	}
	status := row.Status
	switch {
	case status.Available != nil && row.Listing.Failed != nil:
		return failed(plainHarnessProblem(row.HarnessId, row.Listing.Failed.Message), "")
	case status.Available != nil:
		listed, err := modelsOf(client, row.HarnessId, nil)
		if err != nil {
			return failed(err.Error(), "")
		}
		defaultModel := "chosen by the harness"
		for _, model := range listed.Data {
			if model.Default {
				defaultModel = model.ModelId
				break
			}
		}
		return doctorOK(padRight(row.HarnessId, width) + "  " + strconv.Itoa(len(listed.Data)) + " models, default " + defaultModel)
	case status.Outdated != nil:
		return failed(plainHarnessProblem(row.HarnessId, status.Outdated.Message), strings.Join(status.Outdated.Update, " "))
	case status.Missing != nil:
		return failed(plainHarnessProblem(row.HarnessId, status.Missing.Message), "")
	case status.Setup != nil:
		return failed(plainHarnessProblem(row.HarnessId, status.Setup.Message), "")
	}
	return failed(plainHarnessProblem(row.HarnessId, status.Plugin.Message), "")
}

func checkHarnesses(client *api.Client, ping *api.PingResult, talks bool) (doctorSection, []string, int) {
	section := doctorSection{Title: "Coding agents (the harnesses vibest starts)"}
	usable := []string{}
	width := 0
	if !talks {
		why := "is not running"
		if ping != nil {
			protocol := "undefined"
			if value, ok := pingProtocol(*ping); ok {
				protocol = strconv.FormatUint(uint64(value), 10)
			}
			why = "speaks protocol " + protocol
		}
		section.Findings = []update.Finding{doctorNote("not checked: vibestd " + why)}
		return section, usable, width
	}
	var rows api.HarnessListResponse
	if err := client.GetJSON(api.EndpointHarnessList.Path, &rows); err != nil {
		section.Findings = []update.Finding{unanswered("vibestd did not answer the harness list")}
		return section, usable, width
	}
	for _, row := range rows.Data {
		width = max(width, utf8.RuneCountInString(row.HarnessId))
		if row.Status.Available != nil {
			usable = append(usable, row.HarnessId)
		}
	}
	section.Findings = make([]update.Finding, len(rows.Data))
	var group sync.WaitGroup
	for i, row := range rows.Data {
		group.Go(func() { section.Findings[i] = harnessFinding(client, row, width) })
	}
	group.Wait()
	return section, usable, width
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

func queryServer(client *api.Client, usable []string) doctorReplies {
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
	group.Go(func() {
		replies.requests = fetched(func(out *api.ExperimentalServerRequestsResponse) error {
			return client.GetJSON(api.EndpointExperimentalServerRequests.Path, out)
		})
	})
	group.Wait()
	return replies
}

func serverSections(home string, replies doctorReplies, width int) []doctorSection {
	var sections []doctorSection
	if replies.runtimes == nil || len(replies.runtimes.Data) == 0 {
		text := "none loaded; agents have nowhere to run"
		if replies.runtimes == nil {
			text = "vibestd did not list its runtimes"
		}
		sections = append(sections, doctorSection{Title: "Runtimes (where agents run)", Findings: []update.Finding{doctorProblem(text, "")}})
	}
	if replies.runtimes != nil {
		sections = append(sections, runtimeSections(replies.runtimes.Data, width)...)
	}
	configPath := home + "/vibest.json"
	switch {
	case replies.concurrency == nil:
		sections = append(sections, doctorSection{Title: "Concurrency (vibest.json)", Findings: []update.Finding{unanswered("vibestd did not answer the concurrency check")}})
	default:
		var findings []update.Finding
		if replies.concurrency.Max != nil {
			findings = append(findings, doctorOK("at most "+formatNumber(float64(*replies.concurrency.Max))+" live harness processes in this environment"))
		}
		for _, text := range replies.concurrency.Problems {
			findings = append(findings, doctorProblem(text, "fix the rule in "+configPath))
		}
		for _, text := range replies.concurrency.Unsupported {
			findings = append(findings, doctorNote(text))
		}
		if len(findings) > 0 {
			sections = append(sections, doctorSection{Title: "Concurrency (vibest.json)", Findings: findings})
		}
	}
	switch {
	case replies.codemode == nil:
		sections = append(sections, doctorSection{Title: "CodeMode (vibest.json)", Findings: []update.Finding{unanswered("vibestd did not answer the CodeMode check")}})
	case len(replies.codemode.Problems) > 0:
		var findings []update.Finding
		for _, text := range replies.codemode.Problems {
			findings = append(findings, doctorProblem(text, "fix codemode.vibest in "+configPath))
		}
		sections = append(sections, doctorSection{Title: "CodeMode (vibest.json)", Findings: findings})
	}
	switch {
	case replies.mcp == nil:
		sections = append(sections, doctorSection{Title: "MCP servers (mcp.json)", Findings: []update.Finding{unanswered("vibestd did not list its MCP servers")}})
	case len(replies.mcp.Problems) > 0:
		var findings []update.Finding
		for _, text := range replies.mcp.Problems {
			findings = append(findings, doctorProblem(text, "edit "+home+"/mcp.json"))
		}
		sections = append(sections, doctorSection{Title: "MCP servers (mcp.json)", Findings: findings})
	}
	sections = append(sections,
		doctorSection{Title: "Agent definitions", Findings: agentDefinitionFindings(replies.agents)},
		doctorSection{Title: "Plugins", Findings: pluginFindings(replies.plugins, configPath)},
	)
	switch {
	case replies.requests == nil:
		sections = append(sections, doctorSection{Title: "Requests since vibestd started (most frequent)", Findings: []update.Finding{unanswered("vibestd did not list recent requests")}})
	case len(replies.requests.Data) > 0:
		sections = append(sections, doctorSection{Title: "Requests since vibestd started (most frequent)", Findings: requestFindings(*replies.requests)})
	}
	return sections
}

func doctorRun(m *Matches) int {
	home := homes.Vibest
	client := api.Unix(sock.SocketPathIn(home)).WithTimeout(doctorQueryTimeout)
	var sections []doctorSection
	if installs := update.ExtraVibests(); len(installs) > 0 {
		sections = append(sections, doctorSection{Title: "Installs (vibest on PATH)", Findings: installs})
	}
	serverFindings, ping := checkServer(home, client)
	serverFindings = append(serverFindings, testBuiltinsFindings(os.Getenv("VIBEST_TEST_BUILTINS"))...)
	talks := ping != nil && talksProtocol(*ping)
	sections = append(sections, doctorSection{Title: "Background service (vibestd)", Findings: serverFindings})
	harnessSection, usable, width := checkHarnesses(client, ping, talks)
	sections = append(sections, harnessSection)
	if talks {
		sections = append(sections, serverSections(home, queryServer(client, usable), width)...)
	}
	WriteStdoutLine(renderReport(Version, sections))
	noticePing := ping
	if fresh, err := client.Ping(); err == nil {
		noticePing = &fresh
	}
	latest := ""
	if noticePing != nil && noticePing.Update != nil && noticePing.Update.Latest != nil {
		latest = *noticePing.Update.Latest
	}
	if line, ok := update.UpdateNoticeFromEnv(Version, latest); ok {
		notice(line)
	}
	return 0
}

func markSymbol(mark update.FindingMark) string {
	switch mark {
	case update.MarkOK:
		return "✓"
	case update.MarkProblem:
		return "✗"
	}
	return "·"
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

func doctorVerdict(findings []update.Finding) string {
	problems, fixable := 0, false
	for _, finding := range findings {
		if finding.Mark == update.MarkProblem {
			problems++
			fixable = fixable || finding.Fix != ""
		}
	}
	if problems == 0 {
		return "Ready."
	}
	word := strconv.Itoa(problems) + " problem"
	if problems != 1 {
		word += "s"
	}
	if fixable {
		return word + "; run the fix lines above."
	}
	return word + "."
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

func runtimeSections(rows []api.RuntimeCheck, width int) []doctorSection {
	anyHealthy := false
	for _, row := range rows {
		anyHealthy = anyHealthy || runtimeIsHealthy(row)
	}
	sections := make([]doctorSection, len(rows))
	for i, row := range rows {
		failing := update.MarkNote
		if row.Status == "online" || !anyHealthy {
			failing = update.MarkProblem
		}
		var findings []update.Finding
		if row.Status != "online" {
			reason := "unknown"
			if row.Reason != nil {
				reason = *row.Reason
			}
			findings = append(findings, update.Finding{Mark: failing, Text: row.Status + ": " + reason})
		}
		for _, check := range row.Checks {
			text := check.Message
			if check.Subject != nil && *check.Subject != "" {
				text = padRight(*check.Subject, width) + "  " + check.Message
			}
			mark := failing
			if check.Ok {
				mark = update.MarkOK
			}
			fix := ""
			if check.Fix != nil {
				fix = *check.Fix
			}
			findings = append(findings, update.Finding{Mark: mark, Text: text, Fix: fix})
		}
		if len(findings) == 0 {
			findings = append(findings, doctorOK("online"))
		}
		sections[i] = doctorSection{Title: "Runtime: " + row.Name + " (where agents run)", Findings: findings}
	}
	return sections
}

func agentDefinitionFindings(listing *api.AgentListResponse) []update.Finding {
	if listing == nil {
		return []update.Finding{unanswered("vibestd did not list its agent definitions")}
	}
	ids := make([]string, len(listing.Data))
	for i, agent := range listing.Data {
		ids[i] = agent.AgentId
	}
	findings := []update.Finding{doctorOK(strings.Join(ids, ", "))}
	for _, invalid := range listing.Invalid {
		name := invalid.Source
		if invalid.AgentId != nil {
			name = *invalid.AgentId
		}
		findings = append(findings, doctorProblem(name+": "+invalid.Error, "fix or remove "+invalid.Source))
	}
	return findings
}

func renderReport(version string, sections []doctorSection) string {
	lines := []string{"vibest " + version}
	var all []update.Finding
	for _, section := range sections {
		lines = append(lines, "", section.Title)
		for _, finding := range section.Findings {
			lines = append(lines, "  "+markSymbol(finding.Mark)+" "+finding.Text)
			if finding.Fix != "" {
				lines = append(lines, "      fix: "+finding.Fix)
			}
			all = append(all, finding)
		}
	}
	lines = append(lines, "", doctorVerdict(all))
	return strings.Join(lines, "\n")
}
