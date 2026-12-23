package cli

import (
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"strings"
	"syscall"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/harnessdetect"
	"github.com/vibest-dev/vibest/go/sock"
)

type CallerContext struct {
	Cwd           string
	SessionID     string
	ProjectID     *string
	Process       string
	EnvironmentID *string
	Detected      harnessdetect.Result
	Minimal       bool
}

func callerOf(m *Matches) (CallerContext, bool) {
	cwd, ok := currentDirectory()
	if !ok {
		return CallerContext{}, false
	}
	sessionID, _ := sock.AgentSessionFromEnv()
	process, _ := sock.NonEmptyEnv("VIBEST_PROCESS_ID")
	caller := CallerContext{Cwd: cwd, SessionID: sessionID, Process: process, Minimal: minimalAnswer(m)}
	caller.EnvironmentID = m.Optional("routeEnvironmentId")
	caller.ProjectID = m.Optional("routeProjectId")
	if sessionID == "" {
		caller.Detected = harnessdetect.Detect(environment())
	}
	return caller, true
}

func environment() map[string]string {
	env := map[string]string{}
	for _, entry := range os.Environ() {
		if name, value, ok := strings.Cut(entry, "="); ok {
			env[name] = value
		}
	}
	return env
}

func (c CallerContext) isSession() bool {
	return c.SessionID != ""
}

func (c CallerContext) headers() sock.Headers {
	if !c.isSession() {
		return sock.VibestHeaders{
			ProjectID:      valueOr(c.ProjectID, ""),
			Harness:        c.Detected.Harness,
			HarnessSession: c.Detected.HarnessSessionID,
			App:            c.Detected.Host,
			AppSession:     c.Detected.HostSessionID,
			EnvironmentID:  valueOr(c.EnvironmentID, ""),
			UserAgent:      userAgent(),
			Prefer:         c.prefer(),
		}.ToHeaders()
	}
	return sock.VibestHeaders{
		SessionID:     c.SessionID,
		Process:       c.Process,
		Directory:     c.Cwd,
		EnvironmentID: valueOr(c.EnvironmentID, ""),
		UserAgent:     userAgent(),
		Prefer:        c.prefer(),
	}.ToHeaders()
}

func (c CallerContext) prefer() string {
	if c.Minimal {
		return sock.MinimalAnswer
	}
	return ""
}

func userAgent() string {
	return "vibest/" + Version
}

func optional(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func (c CallerContext) apiHeaders() api.CallerHeaders {
	if !c.isSession() {
		headers := api.UserHeaders(c.ProjectID)
		headers.EnvironmentID = c.EnvironmentID
		headers.Harness = optional(c.Detected.Harness)
		headers.HarnessSession = optional(c.Detected.HarnessSessionID)
		headers.App = optional(c.Detected.Host)
		headers.AppSession = optional(c.Detected.HostSessionID)
		headers.UserAgent = new(userAgent())
		headers.Prefer = optional(c.prefer())
		return headers
	}
	headers := api.SessionHeaders(c.SessionID)
	headers.ProjectID = c.ProjectID
	headers.EnvironmentID = c.EnvironmentID
	headers.Directory = new(c.Cwd)
	headers.Process = optional(c.Process)
	headers.UserAgent = new(userAgent())
	headers.Prefer = optional(c.prefer())
	return headers
}

func (c CallerContext) environments() (api.EnvironmentListResponse, error) {
	c.EnvironmentID = nil
	c.Minimal = false
	var data []byte
	var err error
	if c.isSession() {
		data, err = requestAt(c, "GET", api.EndpointEnvironmentList.Path)
	} else {
		data, err = answerAutostart(c, "GET", api.EndpointEnvironmentList.Path, nil)
	}
	_, environments, err := answerAs[api.EnvironmentListResponse](data, err)
	return environments, err
}

func (c CallerContext) targetsLocal() (bool, error) {
	if c.EnvironmentID == nil {
		return true, nil
	}
	environments, err := c.environments()
	if err != nil {
		return false, err
	}
	if environmentIDValue(environments.EnvironmentID) != nil {
		return false, errors.New(unexpectedPayload)
	}
	return *c.EnvironmentID == environments.EnvironmentID, nil
}

func (c *CallerContext) locateProject() bool {
	if c.isSession() || c.ProjectID != nil {
		return true
	}
	local, err := c.targetsLocal()
	if err != nil {
		exitWith(err)
		return false
	}
	if !local {
		return true
	}
	found, err := locateProject(c.Cwd)
	if err != nil {
		exitWith(err)
		return false
	}
	c.ProjectID = optional(found)
	return true
}

func locateProject(directory string) (string, error) {
	socket := socketPath()
	user := CallerContext{Cwd: directory}
	route := api.EndpointProjectLocate.Path + "?directory=" + url.QueryEscape(directory)
	response, err := sendSocketRequest(socket, user, "GET", route, nil)
	if isUnreachable(err) {
		if _, startErr := ensureServer(socket); startErr != nil {
			return "", startErr
		}
		response, err = sendSocketRequest(socket, user, "GET", route, nil)
	}
	if err != nil {
		return "", errors.New(requestErrorLine(err, socket))
	}
	if !response.IsSuccess() {
		apiErr := api.ApiErrorFromResponse(response.Status, response.Body)
		if apiErr.Tagged != nil && apiErr.Tagged.Tag == "NotInRepository" {
			return "", nil
		}
		return "", errors.New(rawErrorLine(apiErr))
	}
	var found api.ProjectLocateResponse
	if err := json.Unmarshal(response.Body, &found); err != nil {
		return "", errors.New(malformedResponse)
	}
	return found.ProjectId, nil
}

func currentDirectory() (string, bool) {
	cwd, err := syscall.Getwd()
	if err != nil || !utf8.ValidString(cwd) {
		return "", false
	}
	return cwd, true
}

func commandLine(command string, args ...*string) string {
	line := command
	for _, arg := range args {
		if arg != nil {
			line += " " + *arg
		}
	}
	return line
}
