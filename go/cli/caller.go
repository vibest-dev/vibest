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
	Process   string
	Machine   string
	Detected  harnessdetect.Result
}

func callerFromEnv() (CallerContext, bool) {
	cwd, ok := currentDirectory()
	if !ok {
		return CallerContext{}, false
	}
	sessionID, _ := sock.AgentSessionFromEnv()
	projectID, _ := sock.NonEmptyEnv("VIBEST_PROJECT_ID")
	harness, _ := sock.NonEmptyEnv("VIBEST_HARNESS")
	process, _ := sock.NonEmptyEnv("VIBEST_PROCESS_ID")
	caller := CallerContext{Cwd: cwd, SessionID: sessionID, ProjectID: projectID, Harness: harness, Process: process}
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
			ProjectID:      c.ProjectID,
			Harness:        c.Detected.Harness,
			HarnessSession: c.Detected.HarnessSessionID,
			App:            c.Detected.Host,
			AppSession:     c.Detected.HostSessionID,
			Machine:        c.Machine,
			UserAgent:      userAgent(),
		}.ToHeaders()
	}
	return sock.VibestHeaders{
		SessionID: c.SessionID,
		Process:   c.Process,
		ProjectID: c.ProjectID,
		Harness:   c.Harness,
		Directory: c.Cwd,
		Machine:   c.Machine,
		UserAgent: userAgent(),
	}.ToHeaders()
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
		headers := api.UserHeaders(optional(c.ProjectID))
		headers.Machine = optional(c.Machine)
		headers.Harness = optional(c.Detected.Harness)
		headers.HarnessSession = optional(c.Detected.HarnessSessionID)
		headers.App = optional(c.Detected.Host)
		headers.AppSession = optional(c.Detected.HostSessionID)
		headers.UserAgent = new(userAgent())
		return headers
	}
	headers := api.SessionHeaders(c.SessionID, optional(c.ProjectID))
	headers.Machine = optional(c.Machine)
	headers.Harness = optional(c.Harness)
	headers.Directory = new(c.Cwd)
	headers.Process = optional(c.Process)
	headers.UserAgent = new(userAgent())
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
	return guidance("Forbidden", "an agent may not run "+run+". This shell carries agent session "+sessionID, "Ask the user to run `"+run+"`. If you are the user, run it as `env -u VIBEST_SESSION_ID "+run+"`, or open a terminal that was not started from an agent.", "user")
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
	return errors.New(guidance("Forbidden", command+" is for the user, and agents never handle secret values", "Ask the user to run `"+run+"` in a terminal of their own.", "user"))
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
