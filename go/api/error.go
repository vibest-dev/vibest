package api

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

type TaggedError struct {
	Status   int
	Tag      string
	Message  string
	Action   string
	ActionBy string
	Body     *sock.Object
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
	message, _ := stringField(object, "message")
	action, _ := stringField(object, "action")
	actionBy, _ := stringField(object, "actionBy")
	return &TaggedError{Status: status, Tag: tag, Message: message, Action: action, ActionBy: actionBy, Body: object}, true
}

func (t *TaggedError) IsProtocolRejected() bool {
	return t.Status == 426 || (t.Status == 409 && t.Tag == "ProtocolRejected")
}

func (t *TaggedError) Error() string {
	line := t.Tag
	if t.Message != "" && t.Message != t.Tag {
		line += ": " + t.Message
	}
	switch {
	case t.Action == "":
		return line
	case t.ActionBy == "user":
		return line + "\nNext (the user): " + t.Action
	}
	return line + "\nNext: " + t.Action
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
		return "ConnectionLost: HTTP transport error: " + e.Detail
	case ErrTimeout:
		return "Timeout: " + e.Detail
	case ErrTagged:
		return e.Tagged.Error()
	case ErrStatus:
		return "HttpError: " + statusLine(e.Status, e.Body)
	case ErrInvalidURL:
		return "InvalidUrl: " + e.Detail
	case ErrInvalidHeader:
		return "InvalidHeader: " + debugQuote(e.Name) + " = " + debugQuote(e.Value)
	case ErrSerialize:
		return "InvalidRequest: failed to serialize " + e.Context + ": " + e.Source.Error()
	case ErrDecode:
		return "InvalidResponse: failed to decode " + e.Context + ": " + e.Source.Error()
	case ErrSseProtocol:
		return "InvalidResponse: SSE protocol error: " + e.Detail
	case ErrSseFailure:
		if e.Tagged != nil {
			return e.Tagged.Error()
		}
		data := strings.TrimSpace(e.Data)
		if data == "" {
			return "StreamFailed: " + e.Event
		}
		return "StreamFailed: " + e.Event + ": " + data
	case ErrServerUnavailable:
		return "ServerUnavailable: " + e.Message
	case ErrIO:
		return "IoError: " + sock.OSErrorText(e.Source)
	}
	return e.Detail
}

func statusLine(status int, body string) string {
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
