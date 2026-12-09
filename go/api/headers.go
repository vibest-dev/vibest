package api

import (
	"strconv"

	"github.com/vibest-dev/vibest/go/sock"
)

type CallerHeaders struct {
	Protocol        uint32
	Caller          *string
	SessionID       *string
	Process         *string
	ProjectID       *string
	Harness         *string
	HarnessSession  *string
	App             *string
	AppSession      *string
	Directory       *string
	Machine         *string
	UserAgent       *string
	OlderRepository *string
}

func ProtocolOnly() CallerHeaders {
	return CallerHeaders{Protocol: sock.ProtocolNumber()}
}

func UserHeaders(projectID *string) CallerHeaders {
	headers := ProtocolOnly()
	headers.Caller = new("user")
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

func StopHeaders(repository string) CallerHeaders {
	headers := ProtocolOnly()
	headers.Caller = new("cli")
	headers.OlderRepository = &repository
	return headers
}

func value(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func item(token, session *string) *string {
	if token == nil {
		return nil
	}
	return new(sock.ItemValue(*token, value(session)))
}

func (h CallerHeaders) HeaderList() (sock.Headers, error) {
	var session *string
	if h.SessionID != nil {
		session = new(sock.SessionValue(*h.SessionID, value(h.Process)))
	}
	entries := []struct {
		name  string
		value *string
	}{
		{sock.HeaderProtocol, new(strconv.FormatUint(uint64(h.Protocol), 10))},
		{sock.HeaderCaller, h.Caller},
		{sock.HeaderSessionId, session},
		{sock.HeaderProjectId, h.ProjectID},
		{sock.HeaderHarness, item(h.Harness, h.HarnessSession)},
		{sock.HeaderApp, item(h.App, h.AppSession)},
		{sock.HeaderDirectory, h.Directory},
		{sock.HeaderMachine, h.Machine},
		{sock.HeaderUserAgent, h.UserAgent},
		{"vibest-repository", h.OlderRepository},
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
