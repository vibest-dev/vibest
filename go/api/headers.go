package api

import (
	"strconv"
	"syscall"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

type CallerHeaders struct {
	Protocol         uint32
	Caller           *string
	SessionID        *string
	ProjectID        *string
	Repository       *string
	Harness          *string
	HarnessSessionID *string
	Cwd              *string
	Runtime          *string
	PluginVersion    *string
	Process          *string
	Remote           *string
	RemoteProject    *string
	RemoteBy         *string
	Token            *string
}

func ProtocolOnly() CallerHeaders {
	return CallerHeaders{Protocol: sock.ProtocolNumber()}
}

func CLIHeaders(repository string) CallerHeaders {
	headers := ProtocolOnly()
	headers.Caller = new("cli")
	headers.Repository = &repository
	return headers
}

func SessionHeaders(sessionID string, projectID *string) CallerHeaders {
	headers := ProtocolOnly()
	headers.Caller = new("session")
	headers.SessionID = &sessionID
	headers.ProjectID = projectID
	return headers
}

func CallerHeadersFromEnv() (CallerHeaders, bool) {
	cwd, err := syscall.Getwd()
	if err != nil || !utf8.ValidString(cwd) {
		return CallerHeaders{}, false
	}
	headers := ProtocolOnly()
	headers.Repository = &cwd
	session, isSession := sock.AgentSessionFromEnv()
	if !isSession {
		headers.Caller = new("cli")
		return headers, true
	}
	headers.Caller = new("session")
	headers.SessionID = &session
	headers.ProjectID = envValue("VIBEST_PROJECT_ID")
	headers.Harness = envValue("VIBEST_HARNESS")
	headers.Cwd = &cwd
	headers.Runtime = envValue("VIBEST_RUNTIME")
	headers.Process = envValue("VIBEST_PROCESS")
	return headers, true
}

func envValue(name string) *string {
	if value, ok := sock.NonEmptyEnv(name); ok {
		return &value
	}
	return nil
}

func (h CallerHeaders) HeaderList() (sock.Headers, error) {
	var cwd *string
	if h.Cwd != nil {
		cwd = new(sock.EncodeURIComponent(*h.Cwd))
	}
	entries := []struct {
		name  string
		value *string
	}{
		{HeaderProtocol, new(strconv.FormatUint(uint64(h.Protocol), 10))},
		{HeaderCaller, h.Caller},
		{HeaderSessionId, h.SessionID},
		{HeaderProjectId, h.ProjectID},
		{HeaderRepository, h.Repository},
		{HeaderHarness, h.Harness},
		{HeaderHarnessSessionId, h.HarnessSessionID},
		{HeaderCwd, cwd},
		{HeaderRuntime, h.Runtime},
		{HeaderPluginVersion, h.PluginVersion},
		{HeaderProcess, h.Process},
		{HeaderRemote, h.Remote},
		{HeaderRemoteProject, h.RemoteProject},
		{HeaderRemoteBy, h.RemoteBy},
		{HeaderToken, h.Token},
	}
	var headers sock.Headers
	for _, entry := range entries {
		if entry.value == nil {
			continue
		}
		if !isVisibleHeaderValue(*entry.value) {
			return nil, &ApiError{Kind: ErrInvalidHeader, Name: entry.name, Value: *entry.value}
		}
		headers = append(headers, sock.Header{Name: entry.name, Value: *entry.value})
	}
	return headers, nil
}

func isVisibleHeaderValue(value string) bool {
	for i := 0; i < len(value); i++ {
		b := value[i]
		if (b < 0x20 && b != '\t') || b >= 0x7f {
			return false
		}
	}
	return true
}
