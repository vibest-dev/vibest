package cli

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const (
	versionProbeTimeout = 15 * time.Second
	updateFloor         = "0.0.2-beta.17"
	stopReplyTimeout    = 55 * time.Second
	stopObserveTimeout  = 15 * time.Second
	observePollInterval = 100 * time.Millisecond
	startPollInterval   = 200 * time.Millisecond
	heapDumpTimeout     = 300 * time.Second
	agentsRefused       = "their calls to vibestd will be refused with a message that names vibest upgrade"
)

var stopRefusalTags = []string{
	"Forbidden",
	"WrongInstance",
	"ServerBusy",
	"ServerStopping",
	"ProtocolRejected",
	"InvalidCaller",
	"InvalidRequestError",
	"NoSuchSession",
}

func serverCommand() *Command {
	return &Command{
		Name:      "server",
		About:     "Start, stop, restart or inspect vibestd",
		LongAbout: "Start, stop, restart or inspect vibestd, the background process every vibest command talks to",
		Subcommands: []*Command{
			{
				Name:   "start",
				About:  "Start vibestd in the background. Exits 0 when it is already running",
				Run:    serverStart,
				Prints: "plain text: where vibestd runs",
			},
			{
				Name:   "stop",
				About:  "Stop vibestd. Agents keep running in their terminals. May refuse while work is still finishing. Exits 0 when it is not running",
				Run:    serverStop,
				Prints: "plain text: whether vibestd stopped",
			},
			{
				Name:    "status",
				About:   "Whether vibestd is running (status running or stopped), with its pid, version, socket and log file: as this vibest finds it. Does not start vibestd",
				Run:     serverStatus,
				Returns: []string{"ServerStatus"},
			},
			{
				Name:  "restart",
				About: "Replace the running vibestd with this vibest, after you confirm. May refuse while work is still finishing. Then asks whether to restart agents still on the old version (every running agent with --agents), keeping their conversations: a working agent is interrupted and told to continue, an idle one resumes on its next message",
				Args: []*Arg{
					{ID: "agents", Long: "agents", Help: "Restart every running agent, not only those still on the old version. A working agent is interrupted and told to continue; an idle one resumes on its next message. Run by an agent session, only the agents of its project", Action: SetTrue},
					{ID: "yes", Long: "yes", Help: "Replace vibestd and restart the agents without asking. For a shell with no terminal", Action: SetTrue},
				},
				Run:    serverRestart,
				Prints: "plain text: the old and the new vibestd, and how many agents restart",
			},
			{
				Name:      "heap-dump",
				About:     "Write vibestd's JavaScript heap snapshot to a new file and print its path",
				LongAbout: "Write vibestd's JavaScript heap snapshot in V8's format (open it in Chrome DevTools: Memory, Load) to a new file and print its absolute path. Without FILE it goes to $VIBEST_HOME/heap/vibestd-<UTC time>.heapsnapshot. It never overwrites a file.\n\nThe file holds everything in vibestd's memory, secrets included: it is created owner-only (0600) and must not be shared unredacted. Do not run it while agents are working: vibestd answers nothing while the snapshot is taken (about 2 to 4 seconds and 1.3 GB of extra memory for a 100 MB heap; 5 to 12 seconds and 2.5 to 3 GB for 250 MB), and meanwhile agents' tool calls are refused, a turn can be marked lost or not started and its reply not collected, a message being delivered can fail, and this environment's links to other environments can drop and reconnect. The files are large and nothing deletes them: delete them yourself when done.",
				Args: []*Arg{
					{ID: "file", Help: "The snapshot file; a relative path is taken from this directory. It must not exist yet", ValueName: "file"},
				},
				Run:    serverHeapDump,
				Prints: "plain text: the absolute path of the heap snapshot",
			},
		},
	}
}

func failure(tag, message string) error {
	return errors.New(tag + ": " + message)
}

var errCancelled = failure("Cancelled", "nothing was changed")

var taggedLine = regexp.MustCompile(`^[A-Z][A-Za-z0-9]*(: \S|\n|$)`)

func exitWith(err error) int {
	if err == nil {
		return 0
	}
	text := err.Error()
	if !taggedLine.MatchString(text) {
		text = "Failed: " + text
	}
	WriteStderrLine(text)
	return 1
}

func exitText(line string) int {
	return exitWith(errors.New(line))
}

func serverStart(m *Matches) int {
	options, err := api.ServerOptionsFor(homes.Vibest)
	if err == nil {
		_, err = api.EnsureServer(options)
	}
	if err != nil {
		return exitWith(err)
	}
	WriteStdoutLine("Running vibestd on " + options.SocketPath)
	return 0
}

func serverStop(m *Matches) int {
	return exitWith(stopServer())
}

func stopServer() error {
	socket := socketPath()
	client := api.Unix(socket)
	ping, err := client.Ping()
	if err != nil {
		if older := olderThanFloor(socket, err); older != nil {
			return older
		}
		WriteStdoutLine("No vibestd is running on " + socket)
		return nil
	}
	if ping.Instance == nil {
		pid, known := pingPid(ping)
		return failure("StopFailed", "This vibest cannot ask "+described(ping)+" to stop. "+stopByHand(socket, pid, known))
	}
	instance := *ping.Instance
	note, failed := sendStopRequest(client, instance, stopReplyTimeout)
	if failed != nil {
		return failure("StopFailed", "Did not stop vibestd: "+failed.message)
	}
	if note != "" {
		WriteStdoutLine(note)
	}
	if _, stopped := waitForOldStop(client, instance, stopObserveTimeout); !stopped {
		return failure("StopFailed", "The vibestd instance "+instance+" still answers on "+socket+" after it was asked to stop; see vibest server status")
	}
	WriteStdoutLine("Stopped vibestd on " + socket)
	return nil
}

func serverStatus(m *Matches) int {
	server := probeVibestd(Version)
	writeJSONLine(server)
	return 0
}

func serverRestart(m *Matches) int {
	command, err := selfCommand()
	if err != nil {
		return exitWith(err)
	}
	caller := restartForServer
	if m.Flag("agents") {
		caller = restartEveryAgent
	}
	return exitWith(restartServer(serverTarget{version: Version, command: command}, m.Flag("yes"), caller))
}

func restartServer(target serverTarget, yes bool, caller restartCaller) error {
	home := homes.Vibest
	var oldCommand []string
	if ping, err := api.Unix(sock.SocketPathIn(home)).Ping(); err == nil {
		oldCommand = ping.Command
	}
	if failed := replaceServer(target, target.command, !yes); failed != nil {
		if failed.outcome == outcomeDeclined {
			WriteStdoutLine(leftMessage(outcomeDeclined) + ".")
			return nil
		}
		next := ""
		if failed.outcome == outcomeNotStarted {
			if oldCommand != nil && !slices.Equal(oldCommand, target.command) {
				next = ". To run the old one again: " + quotedArgv(oldCommand) + " server start"
			} else {
				next = ". See " + home + "/vibestd.log; once that is fixed: vibest server start"
			}
		}
		return errors.New("ReplaceFailed: " + failed.message + next)
	}
	return restartAgents(Version, yes, caller, uint32(os.Getpid()))
}

func serverHeapDump(m *Matches) int {
	return exitWith(heapDump(m, m.Optional("file")))
}

func heapDump(m *Matches, file *string) error {
	caller, ok := callerOf(m)
	if !ok {
		return failure("InvalidInput", "the current directory cannot be read")
	}
	var request api.DebugHeapDumpRequest
	if file != nil {
		path, err := filepath.Abs(*file)
		if err != nil {
			return failure("InvalidInput", *file+": "+err.Error())
		}
		request.Path = &path
	}
	socket := socketPath()
	client := api.UnixWithHeaders(socket, caller.apiHeaders()).WithTimeout(heapDumpTimeout)
	if _, err := client.Ping(); err != nil {
		return errors.New(serverSilent(socket))
	}
	var reply api.DebugHeapDumpResponse
	if err := client.PostJSON(api.EndpointDebugHeapDump.Path, request, &reply); err != nil {
		return errors.New(apiErrorLine(err))
	}
	WriteStdoutLine(reply.Path)
	return nil
}

func probeVersionDisplay(argv []string) string {
	version, err := update.ProbeBinaryVersion(argv, versionProbeTimeout)
	if err != nil {
		return "unreadable (" + err.Error() + ")"
	}
	return version
}

func serverOptionsForTarget(home string, targetCommand, startedFrom []string) (api.ServerOptions, error) {
	socket := sock.SocketPathIn(home)
	if len(targetCommand) == 1 && slices.Equal(targetCommand, startedFrom) {
		options, err := api.ServerOptionsForExecutable(home, targetCommand[0])
		if err != nil {
			return options, err
		}
		options.VibestHome, options.SocketPath, options.LogPath = home, socket, sock.LogPathIn(home)
		return options, nil
	}
	if len(targetCommand) == 0 {
		return api.ServerOptions{}, &api.ApiError{Kind: api.ErrServerUnavailable, Socket: socket, Message: "Empty vibestd command"}
	}
	program := targetCommand[0]
	args := append(slices.Clone(targetCommand[1:]), "server", "--foreground")
	options := api.ServerOptionsForCommand(home, program, program, args)
	if len(targetCommand) == 1 {
		options.Env = append(options.Env, [2]string{"VIBEST_CLI_PATH", program})
	}
	return options, nil
}

type serverTarget struct {
	version string
	command []string
}

type replaceOutcome int

const (
	outcomeDeclined replaceOutcome = iota + 1
	outcomeBusy
	outcomeUnchanged
	outcomeUnknown
	outcomeNotStarted
	outcomeOther
)

type replaceFailed struct {
	outcome replaceOutcome
	message string
}

func leftMessage(outcome replaceOutcome) string {
	switch outcome {
	case outcomeDeclined:
		return "Did not replace vibestd: you declined; it still runs the vibest it was started with"
	case outcomeBusy:
		return "Did not replace vibestd: it refused to stop (see above); it still runs the vibest it was started with"
	case outcomeUnchanged:
		return "Did not replace vibestd: it still runs the vibest it was started with"
	case outcomeUnknown:
		return "Asked vibestd to stop; whether it, the new one or none runs now is not known (see vibest server status)"
	case outcomeNotStarted:
		return "The old vibestd stopped, and the new one did not start"
	}
	return "Asked vibestd to stop, and another vibestd answers now, not the vibest asked for"
}

func formatDuration(duration time.Duration) string {
	if duration >= time.Second && (duration%time.Second)/time.Millisecond == 0 {
		return strconv.FormatInt(int64(duration/time.Second), 10) + "s"
	}
	return strconv.FormatInt(duration.Milliseconds(), 10) + "ms"
}

func startFailureOutcome(err error) replaceOutcome {
	if apiErr, ok := asAPIError(err); ok && apiErr.Kind == api.ErrServerUnavailable && apiErr.Exited {
		return outcomeNotStarted
	}
	return outcomeUnknown
}

func valueOr(value *string, fallback string) string {
	if value == nil {
		return fallback
	}
	return *value
}

func sameCommand(command, target []string) bool {
	return command != nil && slices.Equal(command, target)
}

func isTargetPing(ping, old api.PingResult, target serverTarget) bool {
	return ping.Instance != nil && (old.Instance == nil || *ping.Instance != *old.Instance) &&
		ping.Version == target.version && sameCommand(ping.Command, target.command)
}

func olderThanFloor(socket string, err error) error {
	apiErr, ok := asAPIError(err)
	if !ok {
		return nil
	}
	status, answered := apiErr.StatusCode()
	if !answered || status != 404 {
		return nil
	}
	return failure("UpgradeFailed", "The vibestd on "+socket+" is older than "+updateFloor+", the oldest release this vibest updates from; nothing was stopped. Install "+updateFloor+" once and run that version's server restart, then its upgrade (npm: npm i -g @vibest/cli@"+updateFloor+` && "$(npm prefix -g)/bin/vibest" server restart && "$(npm prefix -g)/bin/vibest" upgrade)`)
}

func replaceServer(target serverTarget, startedFrom []string, confirm bool) *replaceFailed {
	home := homes.Vibest
	socket := sock.SocketPathIn(home)
	client := api.Unix(socket)
	old, err := client.Ping()
	if err != nil {
		if older := olderThanFloor(socket, err); older != nil {
			return &replaceFailed{outcomeUnchanged, older.Error()}
		}
		return &replaceFailed{outcomeUnchanged, "No vibestd answers on " + socket + " (not running, or not reachable); nothing was stopped. To start one: vibest server start"}
	}
	oldPid, oldPidKnown := pingPid(old)
	oldInstance := valueOr(old.Instance, "")
	if reported := probeVersionDisplay(target.command); reported != target.version {
		return &replaceFailed{outcomeUnchanged, "The command `" + quotedArgv(target.command) + " --version` reports " + reported + ", not " + target.version + "; vibestd was not stopped"}
	}
	if !sameCommand(old.Command, target.command) {
		running := "command unknown"
		if old.Command != nil {
			running = quotedArgv(old.Command)
		}
		WriteStdoutLine("Running: " + running + "\nNew:     " + quotedArgv(target.command))
	}
	if confirm {
		if failed := confirmReplace(old, oldPid, oldPidKnown, target); failed != nil {
			return failed
		}
	}
	note, failed := sendStopRequest(client, oldInstance, stopReplyTimeout)
	if failed != nil {
		failed.message = "The old vibestd did not stop: " + failed.message
		return failed
	}
	if note != "" {
		WriteStdoutLine(note)
	}
	answering, stopped := waitForOldStop(client, oldInstance, stopObserveTimeout)
	if !stopped {
		return &replaceFailed{outcomeUnknown, "The vibestd instance " + oldInstance + " still answers " + formatDuration(stopObserveTimeout) + " after its Stop was sent; it was not stopped, or is still stopping. Stop was not sent again and nothing else was done; see vibest server status"}
	}
	started := !answering
	if started {
		if failed := startTarget(home, target, startedFrom); failed != nil {
			return failed
		}
	}
	now, ok := waitForNewServer(client, oldInstance, api.ServerStartTimeout)
	if !ok {
		return &replaceFailed{outcomeUnknown, "The old vibestd stopped answering, and nothing answers on " + socket + " now"}
	}
	if !isTargetPing(now, old, target) {
		startedClause, notStartedClause := "", " (vibest did not start it)"
		if started {
			startedClause, notStartedClause = ", and vibest started "+quotedArgv(target.command), ""
		}
		return &replaceFailed{outcomeOther, "The old vibestd stopped answering" + startedClause + "; " + described(now) + ", instance " + valueOr(now.Instance, "unknown") + ", answers, not vibest " + target.version + " (" + quotedArgv(target.command) + ") as asked" + notStartedClause + ". Nothing more was done"}
	}
	pidText := "unknown"
	if pid, ok := pingPid(now); ok {
		pidText = strconv.FormatUint(pid, 10)
	}
	WriteStdoutLine("Now running vibestd " + now.Version + " (pid " + pidText + ") on " + socket + ", instance " + valueOr(now.Instance, "unknown") + ".")
	return nil
}

func startTarget(home string, target serverTarget, startedFrom []string) *replaceFailed {
	options, err := serverOptionsForTarget(home, target.command, startedFrom)
	if err != nil {
		return &replaceFailed{outcomeNotStarted, "The old vibestd stopped answering, but the new one could not be started: " + err.Error()}
	}
	if _, err := api.EnsureServer(options); err != nil {
		outcome := startFailureOutcome(err)
		detail := err.Error()
		if apiErr, ok := asAPIError(err); ok && apiErr.Kind == api.ErrServerUnavailable {
			detail = apiErr.Message
		}
		state := "the new one did not come up in time and may still be starting"
		if outcome == outcomeNotStarted {
			state = "the new one exited without coming up"
		}
		return &replaceFailed{outcome, "The old vibestd stopped answering, but " + state + ": " + detail}
	}
	return nil
}

func confirmReplace(old api.PingResult, oldPid uint64, oldPidKnown bool, target serverTarget) *replaceFailed {
	if !isInteractive() {
		return &replaceFailed{outcomeUnchanged, "Replacing vibestd needs a yes on a terminal, or --yes; nothing was stopped"}
	}
	oldVersion := old.Version
	if oldVersion == "" {
		oldVersion = "unknown"
	}
	oldPidText := "unknown"
	if oldPidKnown {
		oldPidText = strconv.FormatUint(oldPid, 10)
	}
	question := "Replace vibestd " + oldVersion + " (pid " + oldPidText + ") with " + target.version + "? Agents keep running. [y/N]: "
	if !askYesNo(question, defaultPromptTimeout, false) {
		return &replaceFailed{outcomeDeclined, "Not confirmed; nothing was stopped"}
	}
	return nil
}

func classifyStopReply(err error, replyTimeout time.Duration) (string, *replaceFailed) {
	if err == nil {
		return "", nil
	}
	apiErr, isAPI := asAPIError(err)
	if isAPI && apiErr.IsTimeout() {
		return "No reply to Stop within " + formatDuration(replyTimeout) + "; watching vibestd instead.", nil
	}
	tag := "defect"
	if isAPI {
		switch apiErr.Kind {
		case api.ErrTagged:
			if slices.Contains(stopRefusalTags, apiErr.Tagged.Tag) {
				outcome := outcomeUnchanged
				if apiErr.Tagged.Tag == "ServerBusy" {
					outcome = outcomeBusy
				}
				return "", &replaceFailed{outcome, apiErr.Tagged.Message}
			}
			tag = apiErr.Tagged.Tag
		case api.ErrHTTP, api.ErrStatus:
			tag = "HttpClientError"
		}
	}
	return "The reply to Stop was lost or could not be read (" + tag + "); watching vibestd instead.", nil
}

func sendStopRequest(client *api.Client, oldInstance string, replyTimeout time.Duration) (string, *replaceFailed) {
	stopClient := client.WithTimeout(replyTimeout)
	var reply api.ServerStopResponse
	err := stopClient.PostJSON(api.EndpointServerStop.Path, api.ServerStopRequest{Instance: oldInstance}, &reply)
	return classifyStopReply(err, replyTimeout)
}

func waitForOldStop(client *api.Client, oldInstance string, timeout time.Duration) (answering, stopped bool) {
	deadline := time.Now().Add(timeout)
	for {
		ping, err := client.Ping()
		if err != nil {
			return false, true
		}
		if ping.Instance == nil || *ping.Instance != oldInstance {
			return true, true
		}
		now := time.Now()
		if !now.Before(deadline) {
			return false, false
		}
		time.Sleep(min(observePollInterval, deadline.Sub(now)))
	}
}

func waitForNewServer(client *api.Client, oldInstance string, timeout time.Duration) (api.PingResult, bool) {
	deadline := time.Now().Add(timeout)
	for {
		if ping, err := client.Ping(); err == nil && (ping.Instance == nil || *ping.Instance != oldInstance) {
			return ping, true
		}
		now := time.Now()
		if !now.Before(deadline) {
			return api.PingResult{}, false
		}
		time.Sleep(min(startPollInterval, deadline.Sub(now)))
	}
}

type restartCaller int

const (
	restartForUpgrade restartCaller = iota
	restartForServer
	restartEveryAgent
)

func connectedCLIClient(home string) (*api.Client, error) {
	socket := sock.SocketPathIn(home)
	client := api.UnixWithHeaders(socket, api.UserHeaders(nil))
	ping, err := client.Ping()
	if err != nil {
		return nil, errors.New(requestErrorLine(err, socket))
	}
	if !pingMatchesProtocol(ping) {
		return nil, errors.New(formatIncompatibleServer(socket, ping))
	}
	return client, nil
}

func restartAgents(version string, yes bool, caller restartCaller, afterPid uint32) error {
	home := homes.Vibest
	client, err := connectedCLIClient(home)
	if err != nil {
		return err
	}
	var query api.ExperimentalAgentOutdatedQuery
	if caller == restartEveryAgent {
		query.Current = new(api.ExperimentalAgentOutdatedQueryCurrentTrue)
		if session, ok := sock.AgentSessionFromEnv(); ok {
			client = client.WithHeaders(api.SessionHeaders(session))
		}
	}
	var page api.ExperimentalAgentOutdatedResponse
	if err := client.GetJSONQuery(api.EndpointExperimentalAgentOutdated.Path, query, &page); err != nil {
		return err
	}
	listed := page.Data
	if len(listed) == 0 {
		switch caller {
		case restartForServer:
			WriteStdoutLine("No agent runs an old integration.")
		case restartEveryAgent:
			WriteStdoutLine("No agent is running.")
		}
		return nil
	}
	var restartable, blockedHarnesses []string
	blocked, working, idle := 0, 0, 0
	for _, item := range listed {
		switch {
		case item.Blocked != nil:
			blocked++
			if !slices.Contains(blockedHarnesses, item.Harness) {
				blockedHarnesses = append(blockedHarnesses, item.Harness)
			}
			continue
		case item.Working:
			working++
		default:
			idle++
		}
		restartable = append(restartable, item.SessionId)
	}
	if blocked > 0 {
		WriteStdoutLine(agentCount(blocked) + " cannot restart in place (" + strings.Join(blockedHarnesses, ", ") + ").")
	}
	if len(restartable) == 0 {
		return nil
	}
	if !yes {
		lead := restartLead(version, caller)
		if !isInteractive() {
			WriteStdoutLine(lead + " " + agentSummary(working, idle, caller) + " Not restarted without a terminal (vibest upgrade --yes restarts them); " + agentsRefused + " until then.")
			return nil
		}
		question, defaultYes := restartQuestion(working, idle)
		if !askYesNo(lead+"\n"+question, defaultPromptTimeout, defaultYes) {
			if caller == restartEveryAgent {
				WriteStdoutLine("No agent was restarted.")
			} else {
				WriteStdoutLine("They keep the old integration; " + agentsRefused + ".")
			}
			return nil
		}
	}
	after := api.Float(afterPid)
	if err := client.PostNoContent(api.EndpointExperimentalAgentRestart.Path, api.ExperimentalAgentRestartRequest{SessionIds: restartable, AfterPid: &after}); err != nil {
		return err
	}
	WriteStdoutLine("Restarting " + agentCount(len(restartable)) + " once this command exits.")
	return nil
}

func agentCount(count int) string {
	if count == 1 {
		return "1 agent"
	}
	return strconv.Itoa(count) + " agents"
}

func restartQuestion(working, idle int) (question string, defaultYes bool) {
	var clauses []string
	if working == 1 {
		clauses = append(clauses, "1 working is interrupted and continues")
	} else if working > 1 {
		clauses = append(clauses, strconv.Itoa(working)+" working are interrupted and continue")
	}
	if idle == 1 {
		clauses = append(clauses, "1 idle resumes on its next message")
	} else if idle > 1 {
		clauses = append(clauses, strconv.Itoa(idle)+" idle resume on their next message")
	}
	defaultYes = working == 0
	return confirmPrompt("Restart "+agentCount(working+idle)+"? "+strings.Join(clauses, "; ")+".", defaultYes), defaultYes
}

func restartLead(version string, caller restartCaller) string {
	if caller != restartForUpgrade {
		return "Now running vibestd " + version + "."
	}
	return "Installed vibest " + version + "."
}

func agentSummary(working, idle int, caller restartCaller) string {
	state := "still on the old integration"
	if caller == restartEveryAgent {
		state = "running"
	}
	summary := agentCount(working+idle) + " " + state
	if working > 0 {
		summary += ", " + strconv.Itoa(working) + " working"
	}
	return summary + "."
}
