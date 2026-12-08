package cli

import (
	"errors"
	"syscall"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

type CallerContext struct {
	RepositoryRoot string
	SessionID      string
	ProjectID      string
	Harness        string
	Runtime        string
	Process        string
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
	return CallerContext{RepositoryRoot: cwd, SessionID: sessionID, ProjectID: projectID, Harness: harness, Runtime: runtime, Process: process}, true
}

func (c CallerContext) isSession() bool {
	return c.SessionID != ""
}

func (c CallerContext) headers() sock.Headers {
	if !c.isSession() {
		return sock.VibestHeaders{Caller: "cli", Repository: c.RepositoryRoot}.ToHeaders()
	}
	return sock.VibestHeaders{
		Caller:     "session",
		SessionID:  c.SessionID,
		ProjectID:  c.ProjectID,
		Harness:    c.Harness,
		Runtime:    c.Runtime,
		Process:    c.Process,
		Cwd:        c.RepositoryRoot,
		Repository: c.RepositoryRoot,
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
		return api.CLIHeaders(c.RepositoryRoot)
	}
	headers := api.SessionHeaders(c.SessionID, optional(c.ProjectID))
	headers.Repository = new(c.RepositoryRoot)
	headers.Harness = optional(c.Harness)
	headers.Cwd = new(c.RepositoryRoot)
	headers.Runtime = optional(c.Runtime)
	headers.Process = optional(c.Process)
	return headers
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
