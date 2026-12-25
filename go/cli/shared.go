package cli

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

const pingTimeout = time.Second

func isJSWhitespace(r rune) bool {
	return unicode.IsSpace(r) || r == 0xFEFF
}

func isEmptyInput(text string) bool {
	return strings.TrimFunc(text, isJSWhitespace) == ""
}

type textInputKind int

const (
	textInputEmpty textInputKind = iota
	textInputStdin
)

type textInputError struct {
	kind  textInputKind
	what  string
	cause error
}

func (e *textInputError) Error() string {
	if e.kind == textInputStdin {
		return "StdinReadFailed: " + sock.OSErrorText(e.cause)
	}
	return guidance("InvalidInput", "the "+e.what+" is empty", "Give the "+e.what+"; nothing was sent.", "caller")
}

func readText(raw, what string) (string, error) {
	if raw != "-" {
		return raw, nil
	}
	data, err := io.ReadAll(os.Stdin)
	if err != nil {
		return "", &textInputError{kind: textInputStdin, what: what, cause: err}
	}
	return lossyString(data), nil
}

func readTextInput(raw, what string) (string, error) {
	text, err := readText(raw, what)
	if err != nil {
		return "", err
	}
	if isEmptyInput(text) {
		return "", &textInputError{kind: textInputEmpty, what: what}
	}
	return text, nil
}

func lossyString(data []byte) string {
	if utf8.Valid(data) {
		return string(data)
	}
	var out strings.Builder
	for len(data) > 0 {
		r, size := utf8.DecodeRune(data)
		if r != utf8.RuneError || size > 1 {
			out.Write(data[:size])
			data = data[size:]
			continue
		}
		out.WriteRune(utf8.RuneError)
		data = data[invalidPrefix(data):]
	}
	return out.String()
}

func invalidPrefix(data []byte) int {
	width := 0
	switch b := data[0]; {
	case b >= 0xC2 && b <= 0xDF:
		width = 2
	case b >= 0xE0 && b <= 0xEF:
		width = 3
	case b >= 0xF0 && b <= 0xF4:
		width = 4
	default:
		return 1
	}
	lo, hi := byte(0x80), byte(0xBF)
	switch data[0] {
	case 0xE0:
		lo = 0xA0
	case 0xED:
		hi = 0x9F
	case 0xF0:
		lo = 0x90
	case 0xF4:
		hi = 0x8F
	}
	n := 1
	for n < width && n < len(data) && data[n] >= lo && data[n] <= hi {
		n++
		lo, hi = 0x80, 0xBF
	}
	return n
}

func resolveLexicalPath(cwd, raw string) string {
	if filepath.IsAbs(raw) {
		return filepath.Clean(raw)
	}
	return filepath.Join(cwd, raw)
}

func resolveFromCwd(raw string) (string, bool) {
	cwd, err := syscall.Getwd()
	if err != nil {
		return "", false
	}
	resolved := resolveLexicalPath(cwd, raw)
	return resolved, utf8.ValidString(resolved)
}

var projectPrefix = regexp.MustCompile(sock.ProjectPrefix)

func isProjectPrefix(value string) bool {
	return projectPrefix.MatchString(value)
}

func isASCIIAlnum(b byte) bool {
	return b >= '0' && b <= '9' || b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z'
}

func probePing(socket string) (*sock.Object, bool) {
	response, err := sock.Get(socket, "/api/server/ping", nil, pingTimeout)
	if err != nil || !response.IsSuccess() {
		return nil, false
	}
	parsed, err := sock.ParseJSON(response.Body)
	if err != nil {
		return nil, false
	}
	object, ok := parsed.(*sock.Object)
	if !ok {
		return nil, false
	}
	version, _ := object.Get("version")
	if _, ok := version.(string); !ok {
		return nil, false
	}
	return object, true
}

func executeMutatingVoid(m *Matches, method, route string) int {
	caller, ok := callerOf(m)
	err := errors.New(noCurrentDir)
	if ok {
		err = callIgnoringAnswer(caller, method, route, nil)
	}
	if err != nil {
		return exitWith(err)
	}
	return 0
}

type queryParam struct {
	key   string
	value *string
}

func buildQuery(base string, params ...queryParam) string {
	route := base
	sep := "?"
	for _, param := range params {
		if param.value == nil {
			continue
		}
		route += sep + param.key + "=" + sock.EncodeURIComponent(*param.value)
		sep = "&"
	}
	return route
}

func (m *Matches) Optional(id string) *string {
	if value, ok := m.Value(id); ok {
		return &value
	}
	return nil
}

func pathJoin(base, name string) string {
	switch {
	case strings.HasPrefix(name, "/") || base == "":
		return name
	case strings.HasSuffix(base, "/"):
		return base + name
	}
	return base + "/" + name
}

func launchFailed(message string) string {
	return "SessionLaunchFailed: " + message
}
