package api

import (
	"strconv"

	"github.com/vibest-dev/vibest/go/sock"
)

type CallerHeaders struct {
	Protocol         uint32
	Caller           *string
	SessionID        *string
	ProjectID        *string
	Harness          *string
	HarnessSessionID *string
	Host             *string
	HostSessionID    *string
	Cwd              *string
	Runtime          *string
	PluginVersion    *string
	Process          *string
	Remote           *string
	RemoteProject    *string
	RemoteBy         *string
	Token            *string
	OlderRepository  *string
	Machine          *string
}

func ProtocolOnly() CallerHeaders {
	return CallerHeaders{Protocol: sock.ProtocolNumber()}
}

func CLIHeaders(projectID *string) CallerHeaders {
	headers := ProtocolOnly()
	headers.Caller = new("cli")
	headers.ProjectID = projectID
	return headers
}

func SessionHeaders(sessionID string, projectID *string) CallerHeaders {
	headers := ProtocolOnly()
	headers.Caller = new("session")
	headers.SessionID = &sessionID
	headers.ProjectID = projectID
	return headers
}

func (h CallerHeaders) HeaderList() (sock.Headers, error) {
	entries := []struct {
		name  string
		value *string
	}{
		{HeaderProtocol, new(strconv.FormatUint(uint64(h.Protocol), 10))},
		{HeaderCaller, h.Caller},
		{HeaderSessionId, h.SessionID},
		{HeaderProjectId, h.ProjectID},
		{HeaderHarness, h.Harness},
		{HeaderHarnessSessionId, h.HarnessSessionID},
		{HeaderHost, h.Host},
		{HeaderHostSessionId, h.HostSessionID},
		{HeaderCwd, h.Cwd},
		{HeaderRuntime, h.Runtime},
		{HeaderPluginVersion, h.PluginVersion},
		{HeaderProcess, h.Process},
		{HeaderRemote, h.Remote},
		{HeaderRemoteProject, h.RemoteProject},
		{HeaderRemoteBy, h.RemoteBy},
		{HeaderToken, h.Token},
		{"vibest-repository", h.OlderRepository},
		{HeaderMachine, h.Machine},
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
		if (b < 0x20 && b != '\t') || b == 0x7f {
			return false
		}
	}
	return true
}
