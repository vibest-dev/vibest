package cli

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const (
	versionProbeTimeout               = 15 * time.Second
	firstVersionRestartableWithAgents = "0.0.1-beta.10"
	stopReplyTimeout                  = 55 * time.Second
	stopObserveTimeout                = 15 * time.Second
	observePollInterval               = 100 * time.Millisecond
	startPollInterval                 = 200 * time.Millisecond
	heapDumpTimeout                   = 300 * time.Second
	agentsRefused                     = "their calls to vibestd will be refused with a message that names vibest update"
)

var stopRefusalTags = []string{
	"Forbidden",
	"WrongInstance",
	"ServerBusy",
	"ServerStopping",
	"ProtocolRejected",
	"InvalidCaller",
	"InvalidRequestError",
	"SessionNotFound",
}

func serverCommand() *Command {
	return &Command{
		Name:      "server",
		About:     "Start, stop, restart or inspect vibestd",
		LongAbout: "Start, stop, restart or inspect vibestd, the background process every vibest command talks to",
		Subcommands: []*Command{
			{
				Name:  "start",
				About: "Start vibestd in the background. Exits 0 when it is already running",
				Run:   serverStart,
			},
			{
				Name:  "stop",
				About: "Stop vibestd. Agents keep running in their terminals. May refuse while work is still finishing. Exits 0 when it is not running",
				Run:   serverStop,
			},
			{
				Name:  "status",
				About: "Whether vibestd is running, with its pid, version, socket and log file. Does not start vibestd",
				Run:   serverStatus,
			},
			{
				Name:  "restart",
				About: "Replace the running vibestd with this vibest, after you confirm. May refuse while work is still finishing. Then asks whether to restart agents still on the old version, keeping their conversations",
				Run:   serverRestart,
			},
			{
				Name:      "heap-dump",
				About:     "Write vibestd's JavaScript heap snapshot to a new file and print its path",
				LongAbout: "Write vibestd's JavaScript heap snapshot in V8's format (open it in Chrome DevTools: Memory, Load) to a new file and print its absolute path. Without FILE it goes to $VIBEST_HOME/heap/vibestd-<UTC time>.heapsnapshot. It never overwrites a file.\n\nThe file holds everything in vibestd's memory, secrets included: it is created owner-only (0600) and must not be shared unredacted. Do not run it while agents are working: vibestd answers nothing while the snapshot is taken (about 2 to 4 seconds and 1.3 GB of extra memory for a 100 MB heap; 5 to 12 seconds and 2.5 to 3 GB for 250 MB), and meanwhile agents' tool calls are refused, a turn can be marked lost or not started and its reply not collected, a message being delivered can fail, and this machine's links to other machines can drop and reconnect. The files are large and nothing deletes them: delete them yourself when done.",
				Args: []*Arg{
					{ID: "file", Help: "The snapshot file; a relative path is taken from this directory. It must not exist yet", ValueName: "FILE"},
				},
				Run: serverHeapDump,
			},
		},
	}
}

func exitWith(err error) int {
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	return 0
}

func serverStart(m *Matches) int {
	if refusedToAgent("server start") {
		return 1
	}
	options, err := api.ServerOptionsFromEnv()
	if err == nil {
		_, err = api.EnsureServer(options)
	}
	if err != nil {
		return exitWith(err)
	}
	WriteStdoutLine("vibestd is running on " + options.SocketPath)
	return 0
}

func serverStop(m *Matches) int {
	if refusedToAgent("server stop") {
		return 1
	}
	return exitWith(stopServer())
}

func stopServer() error {
	socket := socketPath()
	client := api.Unix(socket)
	ping, err := client.Ping()
	if err != nil {
		older, recorded := unansweringServer(sock.VibestHome(), err)
		if !recorded {
			WriteStdoutLine("vibestd is not running on " + socket)
			return nil
		}
		pid, _ := pingPid(older)
		if !stopByPid(pid, stopObserveTimeout) {
			return errors.New(described(older) + " does not answer on " + socket + " and still runs " + formatDuration(stopObserveTimeout) + " after SIGTERM; see vibest server status")
		}
		WriteStdoutLine("vibestd stopped on " + socket)
		return nil
	}
	if ping.Instance == nil {
		pid, known := pingPid(ping)
		return errors.New(described(ping) + " cannot be asked to stop by this vibest. " + stopByHand(socket, pid, known))
	}
	instance := *ping.Instance
	note, failed := sendStopRequest(client, instance, stopReplyTimeout)
	if failed != nil {
		return errors.New("vibestd not stopped: " + failed.message)
	}
	if note != "" {
		WriteStdoutLine(note)
	}
	if _, stopped := waitForOldStop(client, instance, stopObserveTimeout); !stopped {
		return errors.New("vibestd instance " + instance + " still answers on " + socket + " after it was asked to stop; see vibest server status")
	}
	WriteStdoutLine("vibestd stopped on " + socket)
	return nil
}

func serverStatus(m *Matches) int {
	home := sock.VibestHome()
	socket := sock.SocketPathIn(home)
	ping, running := probePing(socket)
	writeJSONLine(serverStatusJSON(socket, sock.LogPathIn(home), ping, running))
	return 0
}

func serverStatusJSON(socket, log string, ping *sock.Object, running bool) *sock.Object {
	if !running {
		return sock.NewObject().Set("status", "not running").Set("socket", socket).Set("log", log)
	}
	field := func(key string) any {
		value, _ := ping.Get(key)
		return value
	}
	return sock.NewObject().Set("status", "running").Set("pid", field("pid")).Set("version", field("version")).Set("socket", socket).Set("log", log)
}

func serverRestart(m *Matches) int {
	if refusedToAgent("server restart") {
		return 1
	}
	command, err := selfCommand()
	if err != nil {
		return exitWith(err)
	}
	return exitWith(restartServer(serverTarget{version: Version, command: command}))
}

func restartServer(target serverTarget) error {
	home := sock.VibestHome()
	var oldCommand []string
	if ping, err := api.Unix(sock.SocketPathIn(home)).Ping(); err == nil {
		oldCommand = ping.Command
	}
	if failed := replaceServer(target, target.command, true); failed != nil {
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
	return restartAgents(Version, false, restartForServer, uint32(os.Getpid()))
}

func serverHeapDump(m *Matches) int {
	return exitWith(heapDump(m.Optional("file")))
}

func heapDump(file *string) error {
	caller, ok := callerFromEnv()
	if !ok {
		return errors.New("current directory: unavailable")
	}
	var request api.DebugHeapDumpRequest
	if file != nil {
		path, err := filepath.Abs(*file)
		if err != nil {
			return fmt.Errorf("%s: %w", *file, err)
		}
		request.Path = &path
	}
	socket := socketPath()
	client := api.UnixWithHeaders(socket, caller.apiHeaders()).WithTimeout(heapDumpTimeout)
	ping, err := client.Ping()
	if err != nil {
		return errors.New("vibestd is not running on " + socket)
	}
	if !pingHasCapability(ping, api.CapabilityHeapDump) {
		return errors.New(described(ping) + " cannot write a heap snapshot; run vibest server restart to replace it with this vibest")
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
		options, err := api.ServerOptionsForExecutable(targetCommand[0])
		if err != nil {
			return options, err
		}
		options.VibestHome, options.SocketPath, options.LogPath = home, socket, sock.LogPathIn(home)
		return options, nil
	}
	if len(targetCommand) == 0 {
		return api.ServerOptions{}, &api.ApiError{Kind: api.ErrServerUnavailable, Socket: socket, Message: "empty vibestd command"}
	}
	program := targetCommand[0]
	args := append(slices.Clone(targetCommand[1:]), "server", "--foreground")
	options := api.ServerOptionsForCommand(home, program, program, args)
	if len(targetCommand) == 1 {
		options.Env = append(options.Env, [2]string{"VIBEST_CLI", program})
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
		return "vibestd not replaced: you declined; it still runs the vibest it was started with"
	case outcomeBusy:
		return "vibestd not replaced: it refused to stop (see above); it still runs the vibest it was started with"
	case outcomeUnchanged:
		return "vibestd not replaced: it still runs the vibest it was started with"
	case outcomeUnknown:
		return "vibestd was asked to stop; whether it, the new one or none runs now is not known (see vibest server status)"
	case outcomeNotStarted:
		return "the old vibestd stopped, and the new one did not start"
	}
	return "vibestd was asked to stop, and another vibestd answers now, not the vibest asked for"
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

func replaceServer(target serverTarget, startedFrom []string, confirm bool) *replaceFailed {
	home := sock.VibestHome()
	socket := sock.SocketPathIn(home)
	client := api.Unix(socket)
	old, err := client.Ping()
	recorded := false
	if err != nil {
		if old, recorded = unansweringServer(home, err); !recorded {
			return &replaceFailed{outcomeUnchanged, "no vibestd answers on " + socket + " (not running, or not reachable); nothing was stopped. To start one: vibest server start"}
		}
	}
	oldPid, oldPidKnown := pingPid(old)
	if !recorded && (old.Instance == nil || old.Protocol == nil) {
		return &replaceFailed{outcomeUnchanged, described(old) + " cannot be asked to stop by this vibest (it predates server.stop). " + stopByHand(socket, oldPid, oldPidKnown)}
	}
	oldInstance := valueOr(old.Instance, "")
	if reported := probeVersionDisplay(target.command); reported != target.version {
		return &replaceFailed{outcomeUnchanged, "`" + quotedArgv(target.command) + " --version` reports " + reported + ", not " + target.version + "; vibestd was not stopped"}
	}
	if !sameCommand(old.Command, target.command) {
		running := "command unknown"
		if old.Command != nil {
			running = quotedArgv(old.Command)
		}
		WriteStdoutLine("running: " + running + "\nnew:     " + quotedArgv(target.command))
	}
	if confirm {
		if failed := confirmReplace(old, oldPid, oldPidKnown, target); failed != nil {
			return failed
		}
	}
	answering, stopped := false, true
	if recorded {
		WriteStdoutLine(described(old) + " does not answer server.ping; stopping it by its recorded pid.")
		stopped = stopByPid(oldPid, stopObserveTimeout)
	} else {
		note, failed := sendStopRequest(client, oldInstance, stopReplyTimeout)
		if failed != nil {
			return failed
		}
		if note != "" {
			WriteStdoutLine(note)
		}
		answering, stopped = waitForOldStop(client, oldInstance, stopObserveTimeout)
	}
	if !stopped {
		return &replaceFailed{outcomeUnknown, "vibestd instance " + oldInstance + " still answers " + formatDuration(stopObserveTimeout) + " after its Stop was sent; it was not stopped, or is still stopping. Stop was not sent again and nothing else was done; see vibest server status"}
	}
	started := !answering
	if started {
		if failed := startTarget(home, target, startedFrom); failed != nil {
			return failed
		}
	}
	now, ok := waitForNewServer(client, oldInstance, api.ServerStartTimeout)
	if !ok {
		return &replaceFailed{outcomeUnknown, "the old vibestd stopped answering, and nothing answers on " + socket + " now"}
	}
	if !isTargetPing(now, old, target) {
		startedClause, notStartedClause := "", " (vibest did not start it)"
		if started {
			startedClause, notStartedClause = ", and vibest started "+quotedArgv(target.command), ""
		}
		return &replaceFailed{outcomeOther, "the old vibestd stopped answering" + startedClause + "; " + described(now) + ", instance " + valueOr(now.Instance, "unknown") + ", answers, not vibest " + target.version + " (" + quotedArgv(target.command) + ") as asked" + notStartedClause + ". vibest does nothing more"}
	}
	pidText := "unknown"
	if pid, ok := pingPid(now); ok {
		pidText = strconv.FormatUint(pid, 10)
	}
	WriteStdoutLine("vibestd " + now.Version + " (pid " + pidText + ") is running on " + socket + ", instance " + valueOr(now.Instance, "unknown") + ".")
	return nil
}

func startTarget(home string, target serverTarget, startedFrom []string) *replaceFailed {
	options, err := serverOptionsForTarget(home, target.command, startedFrom)
	if err != nil {
		return &replaceFailed{outcomeNotStarted, err.Error()}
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
		return &replaceFailed{outcome, "the old vibestd stopped answering, but " + state + ": " + detail}
	}
	return nil
}

func confirmReplace(old api.PingResult, oldPid uint64, oldPidKnown bool, target serverTarget) *replaceFailed {
	if !isInteractive() {
		return &replaceFailed{outcomeUnchanged, "replacing vibestd needs a yes on a terminal; nothing was stopped"}
	}
	quietOnly := old.Version == "" || update.CompareVersions(old.Version, firstVersionRestartableWithAgents) < 0
	oldVersion := old.Version
	if oldVersion == "" {
		oldVersion = "unknown"
	}
	oldPidText := "unknown"
	if oldPidKnown {
		oldPidText = strconv.FormatUint(oldPid, 10)
	}
	tail := " Agents keep running. [y/N]: "
	if quietOnly {
		tail = " This old vibestd refuses while any agent is open. [y/N]: "
	}
	question := "Replace vibestd " + oldVersion + " (pid " + oldPidText + ") with " + target.version + "?" + tail
	if !askYesNo(question, defaultPromptTimeout, false) {
		return &replaceFailed{outcomeDeclined, "not confirmed; nothing was stopped"}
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

func currentDirLossy() string {
	cwd, err := syscall.Getwd()
	if err != nil {
		return "."
	}
	return lossyString([]byte(cwd))
}

func sendStopRequest(client *api.Client, oldInstance string, replyTimeout time.Duration) (string, *replaceFailed) {
	headers := api.CLIHeaders(nil)
	headers.OlderRepository = new(currentDirLossy())
	stopClient := client.WithHeaders(headers).WithTimeout(replyTimeout)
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
	restartForUpdate restartCaller = iota
	restartForServer
)

func connectedCLIClient(home string) (*api.Client, error) {
	socket := sock.SocketPathIn(home)
	client := api.UnixWithHeaders(socket, api.CLIHeaders(nil))
	ping, err := client.Ping()
	if err != nil {
		return nil, errors.New(serverUnreachableForAgent(socket))
	}
	if !pingMatchesProtocol(ping) {
		return nil, errors.New(formatIncompatibleServer(socket, ping))
	}
	return client, nil
}

func restartAgents(version string, yes bool, caller restartCaller, afterPid uint32) error {
	home := sock.VibestHome()
	client, err := connectedCLIClient(home)
	if err != nil {
		return err
	}
	var page api.AgentOutdatedResponse
	if err := client.GetJSON(api.EndpointAgentOutdated.Path, &page); err != nil {
		return err
	}
	outdated := page.Data
	if len(outdated) == 0 {
		if caller == restartForServer {
			WriteStdoutLine("No agent runs an old integration.")
		}
		return nil
	}
	var ids, working, restartable []string
	for _, item := range outdated {
		ids = append(ids, item.SessionId)
		if item.Working {
			working = append(working, item.SessionId)
		}
		if item.Blocked == nil {
			restartable = append(restartable, item.SessionId)
		}
	}
	for _, item := range outdated {
		if item.Blocked != nil {
			WriteStdoutLine(item.SessionId + " cannot be restarted in place: " + *item.Blocked + ".")
		}
	}
	if len(restartable) == 0 {
		return nil
	}
	if !yes {
		lead, list := restartLead(version, caller), outdatedList(ids, working)
		if !isInteractive() {
			how := "vibest update --yes"
			if caller == restartForServer {
				how = "vibest server restart in a terminal"
			}
			WriteStdoutLine(lead + " " + list + ". Not restarted without a terminal (" + how + " restarts them); " + agentsRefused + " until then.")
			return nil
		}
		target, conversation := "it", "its conversation"
		if len(restartable) != 1 {
			target, conversation = fmt.Sprintf("these %d agents", len(restartable)), "their conversations"
		}
		prompt := lead + " " + list + ". Restart " + target + " in place and continue " + conversation + "? [Y/n]: "
		if !askYesNo(prompt, defaultPromptTimeout, true) {
			WriteStdoutLine("They keep the old integration; " + agentsRefused + ".")
			return nil
		}
	}
	after := api.Float(afterPid)
	if err := client.PostNoContent(api.EndpointAgentRestart.Path, api.AgentRestartRequest{SessionIds: restartable, After: &after}); err != nil {
		return err
	}
	WriteStdoutLine("Restarting " + strings.Join(restartable, ", ") + " in place once this command exits (outcomes in " + home + "/vibestd.log).")
	return nil
}

func restartLead(version string, caller restartCaller) string {
	if caller == restartForServer {
		return "vibestd " + version + " runs now."
	}
	return "vibest " + version + " installed."
}

func outdatedList(ids, working []string) string {
	busy := ""
	if len(working) > 0 {
		verb := "are"
		if len(working) == 1 {
			verb = "is"
		}
		busy = "; " + strings.Join(working, ", ") + " " + verb + " working"
	}
	noun, verb := "agents", "run"
	if len(ids) == 1 {
		noun, verb = "agent", "runs"
	}
	return fmt.Sprintf("%d %s still %s the old integration (%s%s)", len(ids), noun, verb, strings.Join(ids, ", "), busy)
}

func unansweringServer(home string, pingErr error) (api.PingResult, bool) {
	var apiErr *api.ApiError
	if !errors.As(pingErr, &apiErr) {
		return api.PingResult{}, false
	}
	if status, ok := apiErr.StatusCode(); !ok || status != 404 {
		return api.PingResult{}, false
	}
	data, err := os.ReadFile(filepath.Join(home, "vibestd.pid"))
	if err != nil {
		return api.PingResult{}, false
	}
	var recorded struct {
		Pid     float64 `json:"pid"`
		Version string  `json:"version"`
	}
	if json.Unmarshal(data, &recorded) != nil || recorded.Pid < 1 || recorded.Pid != math.Trunc(recorded.Pid) {
		return api.PingResult{}, false
	}
	pid := strconv.FormatFloat(recorded.Pid, 'f', 0, 64)
	out, err := exec.Command("ps", "-p", pid, "-o", "command=").Output()
	fields := strings.Fields(string(out))
	if err != nil || len(fields) == 0 || (filepath.Base(fields[0]) != "vibest" && filepath.Base(fields[0]) != "vibestd") {
		return api.PingResult{}, false
	}
	return api.PingResult{Version: recorded.Version, Pid: new(api.Float(recorded.Pid))}, true
}

func stopByPid(pid uint64, timeout time.Duration) bool {
	if syscall.Kill(int(pid), syscall.SIGTERM) != nil {
		return true
	}
	deadline := time.Now().Add(timeout)
	for syscall.Kill(int(pid), 0) == nil {
		now := time.Now()
		if !now.Before(deadline) {
			return false
		}
		time.Sleep(min(observePollInterval, deadline.Sub(now)))
	}
	return true
}
