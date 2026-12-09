package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

const promptMaxBytes = 1024 * 1024

type TaggedError struct {
	Status  int
	Tag     string
	Message string
	Body    *sock.Object
}

func TaggedErrorFromResponse(status int, body []byte) (*TaggedError, bool) {
	parsed, err := sock.ParseJSON(body)
	if err != nil {
		return nil, false
	}
	object, ok := parsed.(*sock.Object)
	if !ok {
		return nil, false
	}
	return TaggedErrorFromObject(status, object)
}

func TaggedErrorFromObject(status int, object *sock.Object) (*TaggedError, bool) {
	tag, ok := stringField(object, "_tag")
	if !ok {
		return nil, false
	}
	message, ok := FormatTaggedErrorMessage(tag, object)
	if !ok {
		message = tag
	}
	return &TaggedError{Status: status, Tag: tag, Message: message, Body: object}, true
}

func (t *TaggedError) IsProtocolRejected() bool {
	return t.Status == 426 || (t.Status == 409 && t.Tag == "ProtocolRejected")
}

func (t *TaggedError) Error() string {
	if t.Message == t.Tag || t.Message == "" {
		return t.Tag
	}
	return t.Tag + ": " + t.Message
}

func asObject(value any) (*sock.Object, bool) {
	object, ok := value.(*sock.Object)
	return object, ok
}

func stringField(object *sock.Object, key string) (string, bool) {
	value, _ := object.Get(key)
	text, ok := value.(string)
	return text, ok
}

func arrayField(object *sock.Object, key string) ([]any, bool) {
	value, _ := object.Get(key)
	array, ok := value.([]any)
	return array, ok
}

func stringArray(object *sock.Object, key string) ([]string, bool) {
	array, ok := arrayField(object, key)
	if !ok {
		return nil, false
	}
	out := make([]string, 0, len(array))
	for _, item := range array {
		text, ok := item.(string)
		if !ok {
			return nil, false
		}
		out = append(out, text)
	}
	return out, true
}

func formatAmbiguous(noun string, object *sock.Object) (string, bool) {
	prefix, ok := stringField(object, "prefix")
	if !ok {
		return "", false
	}
	matches, ok := stringArray(object, "matches")
	if !ok {
		return "", false
	}
	return prefix + " matches " + strings.Join(matches, ", ") + "; retry with more characters of the " + noun + " id", true
}

func formatWith(object *sock.Object, key, format string) (string, bool) {
	value, ok := stringField(object, key)
	if !ok {
		return "", false
	}
	return fmt.Sprintf(format, value), true
}

func FormatTaggedErrorMessage(tag string, object *sock.Object) (string, bool) {
	switch tag {
	case "NotInRepository":
		return formatWith(object, "path", "%s is not inside a git repository")
	case "AmbiguousSession":
		return formatAmbiguous("session", object)
	case "AmbiguousIssue":
		return formatAmbiguous("issue", object)
	case "AmbiguousAttention":
		return formatAmbiguous("attention", object)
	case "IssueNotFound":
		return formatWith(object, "ref", "no issue %s in this project")
	case "AttentionNotFound":
		return formatWith(object, "ref", "no attention item %s in this project")
	case "ProjectNotFound":
		return formatWith(object, "project", "no project %s on this machine; run vibest in its folder to start one")
	case "ServerStopping":
		return formatWith(object, "method", "vibestd is stopping to be replaced; %s was not run and nothing was recorded. Run it again once vibestd is back (vibest server status)")
	case "ServerBusy":
		return formatServerBusy(object)
	case "WrongInstance":
		expected, ok := stringField(object, "expected")
		if !ok {
			return "", false
		}
		actual, ok := stringField(object, "actual")
		if !ok {
			actual = "unknown"
		}
		return "vibestd instance " + actual + " answers, not " + expected + "; nothing was stopped", true
	case "SessionRefused":
		plugin, ok := stringField(object, "plugin")
		if !ok {
			return "", false
		}
		reason, ok := stringField(object, "reason")
		if !ok {
			return "", false
		}
		return "refused by " + plugin + ": " + reason, true
	case "PluginsNotActive":
		plugins, ok := stringArray(object, "plugins")
		if !ok {
			return "", false
		}
		if len(plugins) == 0 {
			return "plugins still loading", true
		}
		return "plugins still loading: " + strings.Join(plugins, ", "), true
	case "NoCallingSession":
		return "vibest run is run by an agent in a session; to start working, run vibest in a terminal", true
	case "AgentNotFound":
		return formatAgentNotFound(object)
	case "NoHarnessChosen":
		runnable, ok := stringArray(object, "runnable")
		if !ok {
			return "", false
		}
		note := ""
		if len(runnable) > 0 {
			note = "; this machine can run: " + strings.Join(runnable, ", ")
		}
		return "no harness to inherit: name one, for example `vibest run claude -- <prompt>`" + note, true
	case "AlreadyAdded":
		machine, ok := stringField(object, "machine")
		if !ok {
			return "", false
		}
		id, ok := stringField(object, "id")
		if !ok {
			return "", false
		}
		return "this is the vibestd already added as " + machine + " (" + firstChars(id, 8) + "); use that name", true
	case "PromptTooLarge":
		value, _ := object.Get("bytes")
		number, ok := value.(json.Number)
		if !ok {
			return "", false
		}
		return fmt.Sprintf("the prompt is %s bytes; another machine takes at most %d bytes (1 MiB)", string(number), promptMaxBytes), true
	}
	message, ok := stringField(object, "message")
	if !ok || message == "" {
		return "", false
	}
	return message, true
}

func formatServerBusy(object *sock.Object) (string, bool) {
	blockers, ok := arrayField(object, "blockers")
	if !ok {
		return "", false
	}
	lines := []string{"vibestd was not stopped; still in use by:"}
	for _, item := range blockers {
		blocker, ok := asObject(item)
		if !ok {
			return "", false
		}
		id, ok := stringField(blocker, "id")
		if !ok {
			return "", false
		}
		reason, ok := stringField(blocker, "reason")
		if !ok {
			return "", false
		}
		lines = append(lines, "  "+id+": "+reason)
	}
	return strings.Join(lines, "\n"), true
}

func formatAgentNotFound(object *sock.Object) (string, bool) {
	agent, ok := stringField(object, "agent")
	if !ok {
		return "", false
	}
	if invalid, ok := stringField(object, "invalid"); ok {
		return "agent definition " + agent + " is invalid: " + invalid, true
	}
	known, ok := arrayField(object, "known")
	if !ok {
		return "", false
	}
	formatted := make([]string, 0, len(known))
	for _, item := range known {
		entry, ok := asObject(item)
		if !ok {
			return "", false
		}
		id, ok := stringField(entry, "id")
		if !ok {
			return "", false
		}
		description, ok := stringField(entry, "description")
		if !ok {
			return "", false
		}
		formatted = append(formatted, id+" ("+description+")")
	}
	registered := "none"
	if len(formatted) > 0 {
		registered = strings.Join(formatted, "; ")
	}
	return "no agent definition " + agent + "; registered: " + registered, true
}

func firstChars(text string, n int) string {
	count := 0
	for i := range text {
		if count == n {
			return text[:i]
		}
		count++
	}
	return text
}

type ErrorKind int

const (
	ErrHTTP ErrorKind = iota
	ErrTimeout
	ErrTagged
	ErrStatus
	ErrInvalidURL
	ErrInvalidHeader
	ErrSerialize
	ErrDecode
	ErrSseProtocol
	ErrSseFailure
	ErrServerUnavailable
	ErrIO
)

type ApiError struct {
	Kind     ErrorKind
	Detail   string
	Tagged   *TaggedError
	Status   int
	Message  string
	Body     string
	Name     string
	Value    string
	Context  string
	Source   error
	Event    string
	Data     string
	Socket   string
	Exited   bool
	Connect  bool
	TimedOut bool
}

func ApiErrorFromResponse(status int, body []byte) *ApiError {
	if tagged, ok := TaggedErrorFromResponse(status, body); ok {
		return &ApiError{Kind: ErrTagged, Tagged: tagged}
	}
	bodyText := lossyUTF8(body)
	message := ""
	if parsed, err := sock.ParseJSON(body); err == nil {
		if object, ok := asObject(parsed); ok {
			message, _ = stringField(object, "message")
		}
	}
	if message == "" {
		trimmed := strings.TrimSpace(bodyText)
		message = fmt.Sprintf("HTTP %d", status)
		if trimmed != "" {
			message += ": " + trimmed
		}
	}
	return &ApiError{Kind: ErrStatus, Status: status, Message: message, Body: bodyText}
}

func lossyUTF8(data []byte) string {
	if utf8.Valid(data) {
		return string(data)
	}
	var out strings.Builder
	for len(data) > 0 {
		r, size := utf8.DecodeRune(data)
		if r == utf8.RuneError && size == 1 {
			out.WriteRune(utf8.RuneError)
		} else {
			out.Write(data[:size])
		}
		data = data[size:]
	}
	return out.String()
}

func (e *ApiError) StatusCode() (int, bool) {
	switch e.Kind {
	case ErrTagged:
		return e.Tagged.Status, true
	case ErrStatus:
		return e.Status, true
	}
	return 0, false
}

func (e *ApiError) IsProtocolRejected() bool {
	switch e.Kind {
	case ErrTagged:
		return e.Tagged.IsProtocolRejected()
	case ErrStatus:
		return e.Status == 426
	}
	return false
}

func (e *ApiError) IsConnectError() bool {
	return e.Kind == ErrHTTP && e.Connect
}

func (e *ApiError) IsTimeout() bool {
	return e.Kind == ErrTimeout || (e.Kind == ErrHTTP && e.TimedOut)
}

func (e *ApiError) Unwrap() error {
	return e.Source
}

func (e *ApiError) Error() string {
	switch e.Kind {
	case ErrHTTP:
		return "HTTP transport error: " + e.Detail
	case ErrTimeout:
		return "Timeout: " + e.Detail
	case ErrTagged:
		return e.Tagged.Error()
	case ErrStatus:
		return e.Message
	case ErrInvalidURL:
		return "invalid URL: " + e.Detail
	case ErrInvalidHeader:
		return "invalid HTTP header " + debugQuote(e.Name) + " = " + debugQuote(e.Value)
	case ErrSerialize:
		return "failed to serialize " + e.Context + ": " + e.Source.Error()
	case ErrDecode:
		return "failed to decode " + e.Context + ": " + e.Source.Error()
	case ErrSseProtocol:
		return "SSE protocol error: " + e.Detail
	case ErrSseFailure:
		if e.Tagged != nil {
			return e.Tagged.Error()
		}
		data := strings.TrimSpace(e.Data)
		if data == "" {
			return "SSE stream failure (" + e.Event + ")"
		}
		return "SSE stream failure (" + e.Event + "): " + data
	case ErrServerUnavailable:
		return "ServerUnavailable: " + e.Message
	case ErrIO:
		return "I/O error: " + sock.OSErrorText(e.Source)
	}
	return e.Detail
}

func debugQuote(text string) string {
	var out strings.Builder
	out.WriteByte('"')
	for _, r := range text {
		switch r {
		case 0:
			out.WriteString("\\0")
		case '\t':
			out.WriteString("\\t")
		case '\r':
			out.WriteString("\\r")
		case '\n':
			out.WriteString("\\n")
		case '\\':
			out.WriteString("\\\\")
		case '"':
			out.WriteString("\\\"")
		default:
			if r < 0x20 || (r >= 0x7f && r < 0xa0) {
				fmt.Fprintf(&out, "\\u{%x}", r)
			} else {
				out.WriteRune(r)
			}
		}
	}
	out.WriteByte('"')
	return out.String()
}
