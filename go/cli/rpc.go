package cli

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const (
	pingProbeTimeout = time.Second
	mismatchAction   = "vibest upgrade"
	unknownEffect    = "It is unknown whether the call took effect: check its target before retrying a write; run `vibest server status` if it keeps failing."
	noCurrentDir     = "CurrentDirectoryUnavailable: could not determine current directory"
)

var (
	malformedResponse = guidance("InvalidResponse", "vibestd answered with malformed JSON", unknownEffect, "caller")
	unexpectedPayload = guidance("InvalidResponse", "vibestd answered with a shape this vibest does not expect", unknownEffect, "caller")
)

func guidance(tag, message, action, actionBy string) string {
	return (&api.TaggedError{Tag: tag, Message: message, Action: action, ActionBy: actionBy}).Error()
}

type validationError string

func (e validationError) Error() string {
	return string(e)
}

type bridgeError string

func (e bridgeError) Error() string {
	return string(e)
}

func writeJSONLine(value any) bool {
	WriteStdoutLine(sock.JSON(value))
	return true
}

func writeSerializedJSON(value any) int {
	WriteStdoutLine(sock.JSON(value))
	return 0
}

func expectObject(value any) (any, bool) {
	_, ok := value.(*sock.Object)
	return value, ok
}

func expectPage(value any) (any, bool) {
	_, ok := member(value, "data").([]any)
	return value, ok
}

func expectArray(value any) (any, bool) {
	_, ok := value.([]any)
	return value, ok
}

func serverUnreachableForAgent(socket string) string {
	return guidance("ServerUnavailable", "vibestd is unreachable on "+socket+" (not running, or this process may not connect to its socket)", "Ask the user to check it (`vibest server status`) or to start it (`vibest server start`).", "user")
}

func pingMatchesProtocol(ping api.PingResult) bool {
	return ping.Protocol != nil && float64(*ping.Protocol) == float64(sock.ProtocolNumber())
}

func pingPid(ping api.PingResult) (uint64, bool) {
	if ping.Pid == nil {
		return 0, false
	}
	value := float64(*ping.Pid)
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 1 {
		return 0, false
	}
	return saturatingUint(value, math.MaxUint64), true
}

func pingProtocol(ping api.PingResult) (uint32, bool) {
	if ping.Protocol == nil {
		return 0, false
	}
	value := float64(*ping.Protocol)
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value != math.Trunc(value) {
		return 0, false
	}
	return uint32(saturatingUint(value, math.MaxUint32)), true
}

func saturatingUint(value float64, limit uint64) uint64 {
	if value >= float64(limit) {
		return limit
	}
	return uint64(value)
}

func selfCommand() ([]string, error) {
	exe, err := api.CanonicalCurrentExe()
	if err != nil {
		return nil, errors.New(currentExeError(err))
	}
	return []string{exe}, nil
}

func quotedArgv(argv []string) string {
	quoted := make([]string, len(argv))
	for i, arg := range argv {
		quoted[i] = update.ShellQuote(arg)
	}
	return strings.Join(quoted, " ")
}

func described(ping api.PingResult) string {
	version := ping.Version
	if version == "" {
		version = "unknown"
	}
	pid := "unknown"
	if value, ok := pingPid(ping); ok {
		pid = strconv.FormatUint(value, 10)
	}
	command := "command unknown"
	if ping.Command != nil {
		command = quotedArgv(ping.Command)
	}
	return "vibestd " + version + " (pid " + pid + ", " + command + ")"
}

func stopByHand(socket string, pid uint64, known bool) string {
	pidText, unverified := "<pid>", " (its PID is in vibestd.json next to the socket, not verified)"
	if known {
		pidText, unverified = strconv.FormatUint(pid, 10), ""
	}
	return "To replace it, check that `ps -p " + pidText + " -o command=` shows vibestd run by vibest (`…/bin/vibest` or `…/libexec/vibestd`)" + unverified + ", stop it yourself with `kill -TERM " + pidText + "`, wait until `vibest server status` shows it stopped on " + socket + ", then run: vibest server start"
}

func formatIncompatibleServer(socket string, ping api.PingResult) string {
	protocol := sock.ProtocolNumber()
	serverProtocol, known := pingProtocol(ping)
	got := "no protocol"
	if known {
		got = fmt.Sprintf("protocol %d", serverProtocol)
	}
	clientCmd, err := selfCommand()
	if err != nil {
		clientCmd = []string{"vibest"}
	}
	selfDesc := "vibest " + Version + " (" + quotedArgv(clientCmd) + ")"
	pid, pidKnown := pingPid(ping)
	byHand := strings.TrimPrefix(stopByHand(socket, pid, pidKnown), "To replace it, ")
	serverVer := ping.Version
	if serverVer == "" {
		serverVer = "unknown"
	}
	serverDesc := described(ping)
	if known && serverProtocol > protocol {
		return guidance("IncompatibleServer",
			fmt.Sprintf("%s speaks protocol %d, older than %s on %s, which speaks %s", selfDesc, protocol, serverDesc, socket, got),
			fmt.Sprintf("Run `%s` (again, if this was it): the newest vibest finishes the update and restarts the agents still on the old integration. To keep vibest %s instead (`vibest server restart` cannot, as vibestd refuses this older protocol): %s.", mismatchAction, Version, byHand),
			"user")
	}
	mismatch := "vibestd is older (" + serverVer + ")"
	if protocol <= serverProtocol {
		mismatch = fmt.Sprintf("this agent runs vibest %s (protocol %d), vibestd runs %s (protocol %d)", Version, protocol, serverVer, serverProtocol)
	}
	return guidance("IncompatibleServer",
		fmt.Sprintf("%s. %s on %s speaks %s; %s speaks protocol %d. A package-version difference alone does not require a restart", mismatch, serverDesc, socket, got, selfDesc, protocol),
		fmt.Sprintf("Run `%s`, which restarts vibestd and the agents on one version. If `vibest server restart` cannot replace it: %s.", mismatchAction, byHand),
		"user")
}

func probePingResult(socket string) (api.PingResult, bool) {
	response, err := sock.Get(socket, "/api/server/ping", nil, pingProbeTimeout)
	if err != nil || !response.IsSuccess() {
		return api.PingResult{}, false
	}
	var ping api.PingResult
	if json.Unmarshal(response.Body, &ping) != nil {
		return api.PingResult{}, false
	}
	return ping, true
}

func incompatibleServerFromBody(socket string, body *sock.Object) string {
	ping, ok := probePingResult(socket)
	if !ok {
		ping = api.PingResult{}
		if version, ok := body.Get("version"); ok {
			ping.Version, _ = version.(string)
		}
		if protocol, ok := body.Get("protocol"); ok {
			if number, ok := protocol.(json.Number); ok {
				if value, err := strconv.ParseUint(string(number), 10, 32); err == nil {
					ping.Protocol = new(api.Float(value))
				}
			}
		}
	}
	return formatIncompatibleServer(socket, ping)
}

func socketPath() string {
	return sock.SocketPathIn(sock.VibestHome())
}

func ensureServer(socket string, isAgent bool) (api.PingResult, error) {
	if ping, err := api.Unix(socket).Ping(); err == nil {
		if pingMatchesProtocol(ping) {
			return ping, nil
		}
		return api.PingResult{}, errors.New(formatIncompatibleServer(socket, ping))
	}
	if isAgent {
		return api.PingResult{}, errors.New(serverUnreachableForAgent(socket))
	}
	options, err := api.ServerOptionsFromEnv()
	if err != nil {
		return api.PingResult{}, err
	}
	ping, err := api.StartServer(options)
	if err != nil {
		return api.PingResult{}, err
	}
	if !pingMatchesProtocol(ping) {
		return api.PingResult{}, errors.New(formatIncompatibleServer(socket, ping))
	}
	return ping, nil
}

func connectAPI(caller CallerContext) (*api.Client, api.PingResult, error) {
	socket := socketPath()
	ping, err := ensureServer(socket, caller.isSession())
	if err != nil {
		return nil, api.PingResult{}, err
	}
	return api.UnixWithHeaders(socket, caller.apiHeaders()), ping, nil
}

func awaitServerPing(client *api.Client) (api.PingResult, bool) {
	deadline := time.Now().Add(api.ServerStartTimeout)
	for {
		if ping, err := client.Ping(); err == nil {
			return ping, true
		}
		now := time.Now()
		if !now.Before(deadline) {
			return api.PingResult{}, false
		}
		time.Sleep(min(api.ServerPollInterval, deadline.Sub(now)))
	}
}

func newRequestID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func asAPIError(err error) (*api.ApiError, bool) {
	var apiErr *api.ApiError
	ok := errors.As(err, &apiErr)
	return apiErr, ok
}

func retriable(err error) bool {
	apiErr, ok := asAPIError(err)
	return ok && apiErr.Kind == api.ErrHTTP && !apiErr.IsTimeout()
}

func withRequestedOnClient[T any](client *api.Client, ping api.PingResult, f func(*api.Client, api.PingResult, string) (T, error)) (T, bool) {
	var zero T
	requestID := newRequestID()
	value, err := f(client, ping, requestID)
	var validation validationError
	if err != nil && !errors.As(err, &validation) && retriable(err) {
		retryPing, ok := awaitServerPing(client)
		if !ok {
			dispatchAPIError(err)
			return zero, false
		}
		if !pingMatchesProtocol(retryPing) {
			WriteStderrLine(formatIncompatibleServer(socketPath(), retryPing))
			return zero, false
		}
		value, err = f(client, retryPing, requestID)
	}
	if err == nil {
		return value, true
	}
	if errors.As(err, &validation) {
		WriteStderrLine(validation.Error())
		return zero, false
	}
	dispatchAPIError(err)
	return zero, false
}

func withRequested[T any](caller CallerContext, f func(*api.Client, api.PingResult, string) (T, error)) (T, bool) {
	client, ping, err := connectAPI(caller)
	if err != nil {
		var zero T
		dispatchConnectError(err)
		return zero, false
	}
	return withRequestedOnClient(client, ping, f)
}

func dispatchConnectError(err error) int {
	WriteStderrLine(err.Error())
	return 1
}

func transportFailure(err error) string {
	cause := err.Error()
	if errno, ok := sock.ErrnoOf(err); ok {
		cause = sock.ErrnoText(errno)
	}
	return guidance("ConnectionLost", "the connection to vibestd ended before its answer ("+cause+")", unknownEffect, "caller")
}

func serverSilent(socket string) string {
	return guidance("ServerUnavailable", "vibestd did not answer on "+socket, "Run `vibest server status`; nothing was sent.", "caller")
}

var timedOut = guidance("Timeout", "vibestd did not answer in time", unknownEffect, "caller")

func apiErrorLine(err error) string {
	apiErr, ok := asAPIError(err)
	if !ok {
		return err.Error()
	}
	socket := socketPath()
	switch {
	case apiErr.IsConnectError():
		return serverSilent(socket)
	case apiErr.Kind == api.ErrHTTP && apiErr.TimedOut:
		return timedOut
	case apiErr.Kind == api.ErrHTTP:
		return transportFailure(apiErr.Source)
	case !apiErr.IsProtocolRejected():
		return apiErr.Error()
	}
	var body *sock.Object
	if apiErr.Kind == api.ErrTagged {
		body = apiErr.Tagged.Body
	}
	return incompatibleServerFromBody(socket, body)
}

func httpStatusLine(status int, body string) string {
	message := ""
	if parsed, err := sock.ParseJSON([]byte(body)); err == nil {
		if object, ok := parsed.(*sock.Object); ok {
			if value, ok := object.Get("message"); ok {
				message, _ = value.(string)
			}
		}
	}
	trimmed := strings.TrimSpace(body)
	switch {
	case message != "":
		return fmt.Sprintf("HTTP %d: %s", status, message)
	case trimmed == "":
		return fmt.Sprintf("HTTP %d", status)
	}
	return fmt.Sprintf("HTTP %d: %s", status, trimmed)
}

func rawErrorLine(err error) string {
	if apiErr, ok := asAPIError(err); ok {
		switch {
		case apiErr.Kind == api.ErrDecode:
			return malformedResponse
		case apiErr.Kind == api.ErrStatus && !apiErr.IsProtocolRejected():
			return httpStatusLine(apiErr.Status, apiErr.Body)
		}
	}
	return apiErrorLine(err)
}

func dispatchAPIError(err error) int {
	WriteStderrLine(apiErrorLine(err))
	return 1
}

func sendSocketRequest(socket string, caller CallerContext, method, route string, body []byte) (*sock.Response, error) {
	headers := caller.headers()
	if body != nil {
		headers.Set("content-type", "application/json")
	}
	return sock.Request(socket, method, route, headers, body, api.DefaultTimeout)
}

func requestErrorLine(err error, socket string) string {
	var requestErr *sock.RequestError
	if !errors.As(err, &requestErr) {
		return err.Error()
	}
	switch requestErr.Kind {
	case sock.Unreachable:
		return serverSilent(socket)
	case sock.Timeout:
		return timedOut
	case sock.InvalidResponse:
		return guidance("InvalidResponse", requestErr.Message, unknownEffect, "caller")
	}
	return requestErr.Code + ": " + requestErr.Message
}

func answered(response *sock.Response, err error, socket string) ([]byte, error) {
	if err != nil {
		return nil, errors.New(requestErrorLine(err, socket))
	}
	if response.IsSuccess() {
		return response.Body, nil
	}
	return nil, errors.New(rawErrorLine(api.ApiErrorFromResponse(response.Status, response.Body)))
}

func socketRequest(caller CallerContext, method, route string) (*sock.Response, error) {
	return sendSocketRequest(socketPath(), caller, method, route, nil)
}

func requestAt(caller CallerContext, method, route string) ([]byte, error) {
	socket := socketPath()
	response, err := sendSocketRequest(socket, caller, method, route, nil)
	return answered(response, err, socket)
}

func isUnreachable(err error) bool {
	var requestErr *sock.RequestError
	return errors.As(err, &requestErr) && requestErr.IsUnreachable()
}

func answerAutostart(caller CallerContext, method, route string, body any) ([]byte, error) {
	var payload []byte
	if body != nil {
		payload = []byte(sock.JSON(body))
	}
	socket := socketPath()
	response, err := sendSocketRequest(socket, caller, method, route, payload)
	if isUnreachable(err) {
		if _, startErr := ensureServer(socket, caller.isSession()); startErr != nil {
			return nil, startErr
		}
		response, err = sendSocketRequest(socket, caller, method, route, payload)
	}
	return answered(response, err, socket)
}

func callAutostart(caller CallerContext, method, route string, body any) (any, bool, error) {
	data, err := answerAutostart(caller, method, route, body)
	if err != nil {
		return nil, false, err
	}
	if len(data) == 0 {
		return nil, false, nil
	}
	value, err := sock.ParseJSON(data)
	if err != nil {
		return nil, false, errors.New(malformedResponse)
	}
	return value, true, nil
}

func callIgnoringAnswer(caller CallerContext, method, route string, body any) error {
	_, err := answerAutostart(caller, method, route, body)
	return err
}

func requestAnswer(method, route string, body any) (any, bool, error) {
	return requestAnswerOn(nil, method, route, body)
}

func requestAnswerOn(machine *string, method, route string, body any) (any, bool, error) {
	caller, ok := callerFromEnv()
	if !ok {
		return nil, false, errors.New(noCurrentDir)
	}
	if machine != nil {
		caller.Machine = *machine
	}
	return callAutostart(caller, method, route, body)
}

func requestJSON(method, route string, body any) (any, error) {
	value, _, err := requestAnswer(method, route, body)
	return value, err
}

func executeJSON(method, route string, body any, handle func(any) bool) int {
	return executeJSONOn(nil, method, route, body, handle)
}

func executeJSONOn(machine *string, method, route string, body any, handle func(any) bool) int {
	value, present, err := requestAnswerOn(machine, method, route, body)
	if err == nil && !present {
		err = errors.New(malformedResponse)
	}
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	if !handle(value) {
		WriteStderrLine(unexpectedPayload)
		return 1
	}
	return 0
}

func executeGetJSONLine(m *Matches, route string, transform func(any) (any, bool)) int {
	return executeGetJSONLineOn(m, nil, route, transform)
}

func executeGetJSONLineOn(m *Matches, machine *string, route string, transform func(any) (any, bool)) int {
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	if machine != nil {
		caller.Machine = *machine
	}
	caller.Minimal = minimalAnswer(m)
	value, present, err := callAutostart(caller, "GET", route, nil)
	if err == nil && !present {
		err = errors.New(malformedResponse)
	}
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	if isSpilled(value) {
		writeJSONLine(value)
		return 0
	}
	shaped, ok := transform(value)
	if !ok || !writeJSONLine(shaped) {
		WriteStderrLine(unexpectedPayload)
		return 1
	}
	return 0
}

func printJSON(value any) (int, error) {
	WriteStdoutLine(sock.JSON(value))
	return 0, nil
}

func writeTransformedJSON(value any, transform func(any) (any, bool)) (int, error) {
	shaped, ok := transform(value)
	if !ok {
		return 1, bridgeError(unexpectedPayload)
	}
	return printJSON(shaped)
}

func runVibest(action func(*api.Client, api.PingResult) (int, error)) int {
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	return runVibestWithHeaders(caller.apiHeaders(), !caller.isSession(), action)
}

func runVibestWithHeaders(headers api.CallerHeaders, allowStart bool, action func(*api.Client, api.PingResult) (int, error)) int {
	code, err := bridge(headers, allowStart, action)
	var custom bridgeError
	switch {
	case err == nil:
		return code
	case errors.As(err, &custom):
		WriteStderrLine(custom.Error())
		return 1
	}
	return dispatchAPIError(err)
}

func bridge(headers api.CallerHeaders, allowStart bool, action func(*api.Client, api.PingResult) (int, error)) (int, error) {
	socket := socketPath()
	probe := api.Unix(socket)
	ping, err := probe.Ping()
	if err != nil && !allowStart {
		return 1, &api.ApiError{Kind: api.ErrServerUnavailable, Socket: socket, Message: "vibestd is unreachable on " + socket + " (not running, or this process may not connect to its socket); ask the user to check it, or to run: vibest server start"}
	}
	if err != nil {
		options, err := api.ServerOptionsFromEnv()
		if err != nil {
			return 1, err
		}
		if ping, err = api.EnsureServer(options); err != nil {
			return 1, err
		}
	}
	if !pingMatchesProtocol(ping) {
		return 1, bridgeError(formatIncompatibleServer(socket, ping))
	}
	return action(probe.WithHeaders(headers), ping)
}
