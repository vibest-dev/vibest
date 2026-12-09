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
	Cwd       string
	SessionID string
	ProjectID string
	Harness   string
	Runtime   string
	Process   string
	Machine   string
	Declared  harnessdetect.Result
}

func callerFromEnv() (CallerContext, bool) {
	cwd, ok := currentDirectory()
	if !ok {
		return CallerContext{}, false
	}
	sessionID, _ := sock.AgentSessionFromEnv()
	projectID, _ := sock.NonEmptyEnv("VIBEST_PROJECT_ID")
	harness, _ := sock.NonEmptyEnv("VIBEST_HARNESS")
	runtime, _ := sock.NonEmptyEnv("VIBEST_RUNTIME")
	process, _ := sock.NonEmptyEnv("VIBEST_PROCESS")
	caller := CallerContext{Cwd: cwd, SessionID: sessionID, ProjectID: projectID, Harness: harness, Runtime: runtime, Process: process}
	if !caller.isSession() {
		caller.Declared = declaredHarness(os.Environ())
	}
	return caller, true
}

func declaredHarness(entries []string) harnessdetect.Result {
	env := map[string]string{}
	for _, entry := range entries {
		if key, value, ok := strings.Cut(entry, "="); ok {
			env[key] = value
		}
	}
	found := harnessdetect.Detect(env)
	found.HarnessSessionID = headerValue(found.HarnessSessionID)
	found.HostSessionID = headerValue(found.HostSessionID)
	return found
}

func headerValue(value string) string {
	if len(value) > 256 || !utf8.ValidString(value) {
		return ""
	}
	return value
}

func (c CallerContext) isSession() bool {
	return c.SessionID != ""
}

func (c CallerContext) headers() sock.Headers {
	if !c.isSession() {
		return sock.VibestHeaders{
			Caller:           "cli",
			ProjectID:        c.ProjectID,
			Machine:          c.Machine,
			Harness:          c.Declared.Harness,
			HarnessSessionID: c.Declared.HarnessSessionID,
			Host:             c.Declared.Host,
			HostSessionID:    c.Declared.HostSessionID,
		}.ToHeaders()
	}
	return sock.VibestHeaders{
		Caller:    "session",
		SessionID: c.SessionID,
		ProjectID: c.ProjectID,
		Harness:   c.Harness,
		Runtime:   c.Runtime,
		Process:   c.Process,
		Cwd:       c.Cwd,
		Machine:   c.Machine,
	}.ToHeaders()
}

func optional(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func (c CallerContext) apiHeaders() api.CallerHeaders {
	if !c.isSession() {
		headers := api.CLIHeaders(optional(c.ProjectID))
		headers.Machine = optional(c.Machine)
		headers.Harness = optional(c.Declared.Harness)
		headers.HarnessSessionID = optional(c.Declared.HarnessSessionID)
		headers.Host = optional(c.Declared.Host)
		headers.HostSessionID = optional(c.Declared.HostSessionID)
		return headers
	}
	headers := api.SessionHeaders(c.SessionID, optional(c.ProjectID))
	headers.Machine = optional(c.Machine)
	headers.Harness = optional(c.Harness)
	headers.Cwd = new(c.Cwd)
	headers.Runtime = optional(c.Runtime)
	headers.Process = optional(c.Process)
	return headers
}

func (c *CallerContext) locateProject() bool {
	if c.isSession() || c.ProjectID != "" {
		return true
	}
	found, err := locateProject(c.Cwd)
	if err != nil {
		WriteStderrLine(err.Error())
		return false
	}
	c.ProjectID = found
	return true
}

func locateProject(directory string) (string, error) {
	socket := socketPath()
	user := CallerContext{Cwd: directory}
	route := api.EndpointProjectLocate.Path + "?directory=" + url.QueryEscape(directory)
	response, err := sendSocketRequest(socket, user, "GET", route, nil)
	if isUnreachable(err) {
		if _, startErr := ensureServer(socket, false); startErr != nil {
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

func userOnlyRefusal(command, sessionID string) string {
	run := "vibest"
	if command != "" {
		run = "vibest " + command
	}
	return "Forbidden: an agent may not run " + run + "; ask the user to. This shell carries agent session " + sessionID + ". If you are the user, run it as env -u VIBEST_SESSION_ID " + run + ", or open a terminal that was not started from an agent."
}

func checkUserOnly(command string) error {
	if sessionID, ok := sock.AgentSessionFromEnv(); ok {
		return errors.New(userOnlyRefusal(command, sessionID))
	}
	return nil
}

func refusedToAgent(command string) bool {
	if err := checkUserOnly(command); err != nil {
		WriteStderrLine(err.Error())
		return true
	}
	return false
}

func refuseToAgent(command, run string) error {
	if _, ok := sock.AgentSessionFromEnv(); !ok {
		return nil
	}
	return errors.New("Forbidden: " + command + " is for the user, and agents never handle secret values.\nTell the user to run this in a terminal of their own:\n  " + run)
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
