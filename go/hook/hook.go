package hook

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

const usage = "usage: vibest harness hook <route> [header: value]...\n"

var retryDelays = []time.Duration{100 * time.Millisecond, 300 * time.Millisecond, 900 * time.Millisecond}

const attemptTimeout = 5 * time.Second

const (
	personTimeout = 24 * time.Hour
	personRetry   = time.Second
)

type attempt struct {
	ok     bool
	body   []byte
	retry  bool
	final  bool
	reason string
	detail string
}

func failed(retry bool, reason, detail string) attempt {
	return attempt{retry: retry, reason: reason, detail: detail}
}

type hookEnv struct {
	vibestHome string
	sessionID  string
	process    string
}

func envFromProcess(vibestHome string) hookEnv {
	process, _ := sock.NonEmptyEnv("VIBEST_PROCESS_ID")
	return hookEnv{
		vibestHome: vibestHome,
		sessionID:  os.Getenv("VIBEST_SESSION_ID"),
		process:    process,
	}
}

func buildHeaders(env hookEnv, headerLines []string) sock.Headers {
	headers := append(sock.Headers{{Name: "content-type", Value: "text/plain"}}, sock.VibestHeaders{
		SessionID: env.sessionID,
		Process:   env.process,
	}.ToHeaders()...)
	for _, line := range headerLines {
		name, value, found := strings.Cut(line, ":")
		if !found {
			continue
		}
		key := asciiLower(strings.TrimSpace(name))
		if key != "" {
			headers.Set(key, strings.TrimSpace(value))
		}
	}
	return headers
}

func asciiLower(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + 'a' - 'A'
		}
	}
	return string(b)
}

func postOnce(socketPath, route string, headers sock.Headers, body []byte, timeout time.Duration) attempt {
	response, err := sock.Post(socketPath, route, headers, body, timeout)
	if err == nil {
		if response.IsSuccess() {
			return attempt{ok: true, body: response.Body}
		}
		status := strconv.Itoa(response.Status)
		result := failed(response.Status == 503,
			"vibest harness hook failed (HTTP "+status+")",
			"http="+status+": "+lossyUTF8(response.Body))
		result.final = response.Status < 500
		return result
	}
	return failure(err)
}

func failure(err error) attempt {
	var requestErr *sock.RequestError
	if !errors.As(err, &requestErr) {
		return failed(false, "vibest harness hook failed (EIO)", "EIO: "+err.Error())
	}
	switch requestErr.Kind {
	case sock.Unreachable:
		return failed(true, "vibestd unreachable", requestErr.Error())
	case sock.Timeout:
		return failed(requestErr.Code == "EAGAIN", "vibest harness hook failed (timeout)", "timeout: request timed out")
	case sock.InvalidResponse:
		return failed(false, "vibest harness hook failed (response)", requestErr.Message)
	}
	return failed(false, "vibest harness hook failed ("+requestErr.Code+")", requestErr.Error())
}

func postWithRetry(socketPath, route string, headers sock.Headers, body []byte, delays []time.Duration, timeout time.Duration) attempt {
	for _, delay := range delays {
		result := postOnce(socketPath, route, headers, body, timeout)
		if result.ok || !result.retry {
			return result
		}
		time.Sleep(delay)
	}
	return postOnce(socketPath, route, headers, body, timeout)
}

func askPerson(socketPath, route string, headers sock.Headers, body []byte, pause time.Duration) attempt {
	for {
		result := postOnce(socketPath, route, headers, body, personTimeout)
		if result.ok || result.final {
			return result
		}
		time.Sleep(pause)
	}
}

func appendFailureLog(home string, headers sock.Headers, route, detail string) {
	harness, ok := headers.Get(sock.HeaderHarness)
	if !ok {
		harness = "hook"
	}
	sessionID, _ := headers.Get(sock.HeaderSessionId)
	line := fmt.Sprintf("timestamp=%s level=WARN run=hook message=\"did not reach vibestd\" harness=%s route=%s session.id=%s detail=%s",
		sock.UTCNowISO(), logfmtValue(harness), logfmtValue(route), logfmtValue(sessionID), logfmtValue(detail))
	sock.AppendServerLog(home, line)
}

func logfmtValue(value string) string {
	bare := value != "" && !strings.ContainsFunc(value, func(r rune) bool {
		return unicode.Is(unicode.White_Space, r) || r == '=' || r == '"' || r == '\\'
	})
	if bare {
		return value
	}
	var quoted strings.Builder
	quoted.WriteByte('"')
	for _, r := range value {
		switch r {
		case '"':
			quoted.WriteString("\\\"")
		case '\\':
			quoted.WriteString("\\\\")
		case '\n':
			quoted.WriteString("\\n")
		case '\r':
			quoted.WriteString("\\r")
		case '\t':
			quoted.WriteString("\\t")
		default:
			quoted.WriteRune(r)
		}
	}
	quoted.WriteByte('"')
	return quoted.String()
}

func lossyUTF8(data []byte) string {
	var out strings.Builder
	for len(data) > 0 {
		r, size := utf8.DecodeRune(data)
		if r != utf8.RuneError || size > 1 {
			out.Write(data[:size])
			data = data[size:]
			continue
		}
		out.WriteRune(utf8.RuneError)
		data = data[invalidPrefixLen(data):]
	}
	return out.String()
}

func invalidPrefixLen(data []byte) int {
	lead := data[0]
	need := 0
	low, high := byte(0x80), byte(0xBF)
	switch {
	case lead >= 0xC2 && lead <= 0xDF:
		need = 1
	case lead == 0xE0:
		need, low = 2, 0xA0
	case lead == 0xED:
		need, high = 2, 0x9F
	case lead >= 0xE1 && lead <= 0xEF:
		need = 2
	case lead == 0xF0:
		need, low = 3, 0x90
	case lead == 0xF4:
		need, high = 3, 0x8F
	case lead >= 0xF1 && lead <= 0xF3:
		need = 3
	default:
		return 1
	}
	n := 1
	for n <= need && n < len(data) && data[n] >= low && data[n] <= high {
		n++
		low, high = 0x80, 0xBF
	}
	return n
}

func runRoute(route string, headerLines []string, env hookEnv, body []byte, stdout, stderr io.Writer) int {
	headers := buildHeaders(env, headerLines)
	socketPath := sock.SocketPathIn(env.vibestHome)
	var result attempt
	if strings.HasSuffix(route, "/request") {
		result = askPerson(socketPath, route, headers, body, personRetry)
	} else {
		result = postWithRetry(socketPath, route, headers, body, retryDelays, attemptTimeout)
	}
	if result.ok {
		_, _ = stdout.Write(result.body)
		return 0
	}
	appendFailureLog(env.vibestHome, headers, route, result.detail)
	_, _ = fmt.Fprintln(stderr, result.reason)
	return 1
}

func Run(vibestHome string, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) == 0 || !sock.IsValidRoute(args[0]) {
		_, _ = io.WriteString(stderr, usage)
		return 2
	}
	body, err := io.ReadAll(stdin)
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "vibest harness hook failed (stdin: %s)\n", sock.OSErrorText(err))
		return 1
	}
	return runRoute(args[0], args[1:], envFromProcess(vibestHome), body, stdout, stderr)
}
