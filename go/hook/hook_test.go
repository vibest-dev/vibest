package hook

import (
	"bufio"
	"bytes"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

type hookOutput struct {
	code   int
	stdout string
	stderr string
}

func listen(t *testing.T, home string) *net.UnixListener {
	t.Helper()
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: sock.SocketPathIn(home), Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	return listener
}

func accept(t *testing.T, listener *net.UnixListener) (net.Conn, testkit.Request) {
	t.Helper()
	_ = listener.SetDeadline(time.Now().Add(5 * time.Second))
	conn, err := listener.Accept()
	if err != nil {
		t.Error(err)
		return nil, testkit.Request{}
	}
	request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
	return conn, request
}

func serve(t *testing.T, listener *net.UnixListener, replies ...string) (<-chan testkit.Request, *atomic.Int32) {
	requests := make(chan testkit.Request, len(replies))
	var attempts atomic.Int32
	go func() {
		defer close(requests)
		for _, reply := range replies {
			conn, request := accept(t, listener)
			if conn == nil {
				return
			}
			attempts.Add(1)
			_, _ = conn.Write([]byte(reply))
			_ = conn.Close()
			requests <- request
		}
	}()
	return requests, &attempts
}

func runHook(t *testing.T, home string, args []string, env map[string]string, stdin string) hookOutput {
	t.Helper()
	for _, name := range []string{"VIBEST_SESSION_ID", "VIBEST_PROCESS_ID"} {
		t.Setenv(name, env[name])
	}
	var stdout, stderr bytes.Buffer
	code := Run(home, args, strings.NewReader(stdin), &stdout, &stderr)
	return hookOutput{code, stdout.String(), stderr.String()}
}

func readLog(t *testing.T, home string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(home, "vibestd.log"))
	if err != nil {
		t.Fatalf("read vibestd.log: %v", err)
	}
	return string(data)
}

func assertNoLog(t *testing.T, home string) {
	t.Helper()
	if _, err := os.Stat(filepath.Join(home, "vibestd.log")); err == nil {
		t.Fatal("vibestd.log exists")
	}
}

func assertOutput(t *testing.T, got hookOutput, want hookOutput) {
	t.Helper()
	if got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestBuildsIdentityHeadersAndAppliesOverrides(t *testing.T) {
	headers := buildHeaders(hookEnv{vibestHome: "/tmp/vibest", sessionID: "ses_123", process: "789"},
		[]string{"Content-Type: application/json", "vibest-harness: grok", "user-agent: vibest-grok/0.0.2"})
	want := map[string]string{
		"content-type":      "application/json",
		"vibest-protocol":   sock.Protocol,
		"vibest-session-id": "ses_123;process=789",
		"vibest-harness":    "grok",
		"user-agent":        "vibest-grok/0.0.2",
	}
	for name, value := range want {
		if got, _ := headers.Get(name); got != value {
			t.Errorf("%s = %q, want %q", name, got, value)
		}
	}
}

func TestOmitsTheSessionWhenUnset(t *testing.T) {
	headers := buildHeaders(hookEnv{vibestHome: "/tmp/vibest"}, nil)
	if got, _ := headers.Get("content-type"); got != "text/plain" {
		t.Errorf("content-type = %q", got)
	}
	if got, ok := headers.Get("vibest-session-id"); ok {
		t.Errorf("vibest-session-id = %q; want absent", got)
	}
	if got, _ := buildHeaders(hookEnv{sessionID: "ses_1"}, nil).Get("vibest-session-id"); got != "ses_1" {
		t.Errorf("vibest-session-id without a process = %q", got)
	}
}

func TestTimeoutDoesNotRetry(t *testing.T) {
	home := testkit.TempDir(t)
	listener := listen(t, home)
	var attempts atomic.Int32
	done := make(chan struct{})
	go func() {
		defer close(done)
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		attempts.Add(1)
		time.Sleep(400 * time.Millisecond)
		_ = conn.Close()
	}()
	headers := buildHeaders(hookEnv{vibestHome: home, sessionID: "ses_t"}, nil)
	result := postWithRetry(sock.SocketPathIn(home), "/api/hook/slow", headers, []byte("{}"),
		[]time.Duration{10 * time.Millisecond, 20 * time.Millisecond, 30 * time.Millisecond}, 100*time.Millisecond)
	<-done
	if attempts.Load() != 1 {
		t.Fatalf("attempts = %d", attempts.Load())
	}
	if result.ok || result.retry || result.reason != "vibest harness hook failed (timeout)" {
		t.Fatalf("result = %+v", result)
	}
}

func TestARequestToThePersonIsAskedAgainWhenVibestdRestarts(t *testing.T) {
	home := testkit.TempDir(t)
	requests, attempts := serve(t, listen(t, home), "", "HTTP/1.1 200 OK\r\ncontent-length: 12\r\n\r\n{\"yes\":true}")
	result := askPerson(sock.SocketPathIn(home), "/api/hook/claude/request", buildHeaders(hookEnv{vibestHome: home, sessionID: "ses_p"}, nil),
		[]byte(`{"tool_name":"Edit"}`), 10*time.Millisecond)
	if !result.ok || string(result.body) != `{"yes":true}` || attempts.Load() != 2 {
		t.Fatalf("result = %+v after %d attempts", result, attempts.Load())
	}
	for request := range requests {
		if string(request.Body) != `{"tool_name":"Edit"}` {
			t.Fatalf("body = %q", request.Body)
		}
	}
}

func TestPostsHeadersAndEchoes200Body(t *testing.T) {
	home := testkit.TempDir(t)
	listener := listen(t, home)
	requests := make(chan testkit.Request, 1)
	go func() {
		conn, request := accept(t, listener)
		if conn == nil {
			close(requests)
			return
		}
		_ = testkit.WriteJSONResponse(conn, "200 OK", `{"decision":"allow","echo":`+request.Body+"}")
		_ = conn.Close()
		requests <- request
	}()

	output := runHook(t, home,
		[]string{"/api/hook/grok/guard", "vibest-harness: grok", "user-agent: vibest-grok/0.0.2-beta.11", "content-type: application/json"},
		map[string]string{"VIBEST_SESSION_ID": "ses_alpha", "VIBEST_PROCESS_ID": "3"},
		`{"tool":"bash"}`)
	captured := <-requests

	assertOutput(t, output, hookOutput{0, `{"decision":"allow","echo":{"tool":"bash"}}`, ""})
	assertNoLog(t, home)
	if captured.Line != "POST /api/hook/grok/guard HTTP/1.1" {
		t.Errorf("request line = %q", captured.Line)
	}
	want := map[string]string{
		"vibest-protocol":   sock.Protocol,
		"vibest-session-id": "ses_alpha;process=3",
		"vibest-harness":    "grok",
		"user-agent":        "vibest-grok/0.0.2-beta.11",
		"content-type":      "application/json",
	}
	for name, value := range want {
		if captured.Headers[name] != value {
			t.Errorf("%s = %q, want %q", name, captured.Headers[name], value)
		}
	}
	if captured.Body != `{"tool":"bash"}` {
		t.Errorf("body = %q", captured.Body)
	}
}

func TestDecodesChunked200Response(t *testing.T) {
	home := testkit.TempDir(t)
	requests, _ := serve(t, listen(t, home),
		"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n6\r\nhello \r\n5\r\nworld\r\n0\r\n\r\n")
	output := runHook(t, home, []string{"/api/hook/ready"}, nil, "ping")
	<-requests
	assertOutput(t, output, hookOutput{0, "hello world", ""})
}

func TestRetries503ThenSucceedsOn200(t *testing.T) {
	home := testkit.TempDir(t)
	busy := "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 4\r\n\r\nbusy"
	_, attempts := serve(t, listen(t, home), busy, busy, "HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nrecovered")
	output := runHook(t, home, []string{"/api/hook/ready"}, nil, "payload")
	assertOutput(t, output, hookOutput{0, "recovered", ""})
	if attempts.Load() != 3 {
		t.Fatalf("attempts = %d", attempts.Load())
	}
	assertNoLog(t, home)
}

func TestFailsAfterFour503AttemptsAndLogs(t *testing.T) {
	home := testkit.TempDir(t)
	draining := "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 8\r\n\r\ndraining"
	_, attempts := serve(t, listen(t, home), draining, draining, draining, draining)
	output := runHook(t, home, []string{"/api/hook/agy/guard", "vibest-harness: agy"},
		map[string]string{"VIBEST_SESSION_ID": "ses_503"}, "{}")
	assertOutput(t, output, hookOutput{1, "", "vibest harness hook failed (HTTP 503)\n"})
	if attempts.Load() != 4 {
		t.Fatalf("attempts = %d", attempts.Load())
	}
	log := readLog(t, home)
	if !strings.Contains(log, `message="did not reach vibestd" harness=agy route=/api/hook/agy/guard session.id=ses_503 detail="http=503: draining"`) {
		t.Fatalf("unexpected log: %s", log)
	}
}

func TestMissingSocketReportsUnreachableAndLogsENOENT(t *testing.T) {
	home := testkit.TempDir(t)
	output := runHook(t, home, []string{"/api/hook/ready"}, map[string]string{"VIBEST_SESSION_ID": "ses_missing"}, "")
	assertOutput(t, output, hookOutput{1, "", "vibestd unreachable\n"})
	log := readLog(t, home)
	if !strings.Contains(log, `message="did not reach vibestd" harness=hook route=/api/hook/ready session.id=ses_missing detail="ENOENT:`) {
		t.Fatalf("unexpected log: %s", log)
	}
}

func TestStaleSocketReportsUnreachableAndLogsECONNREFUSED(t *testing.T) {
	home := testkit.TempDir(t)
	listener := listen(t, home)
	listener.SetUnlinkOnClose(false)
	_ = listener.Close()
	output := runHook(t, home, []string{"/api/hook/ready"}, map[string]string{"VIBEST_SESSION_ID": "ses_refused"}, "")
	if output.code != 1 || output.stderr != "vibestd unreachable\n" {
		t.Fatalf("output = %+v", output)
	}
	log := readLog(t, home)
	if !strings.Contains(log, `did not reach vibestd" harness=`) || !strings.Contains(log, `detail="ECONNREFUSED:`) {
		t.Fatalf("unexpected log: %s", log)
	}
}

func TestStatus409DoesNotRetry(t *testing.T) {
	home := testkit.TempDir(t)
	_, attempts := serve(t, listen(t, home), "HTTP/1.1 409 Conflict\r\nContent-Length: 17\r\n\r\nprotocol mismatch")
	output := runHook(t, home, []string{"/api/hook/grok/guard", "vibest-harness: grok"},
		map[string]string{"VIBEST_SESSION_ID": "ses_409"}, "{}")
	assertOutput(t, output, hookOutput{1, "", "vibest harness hook failed (HTTP 409)\n"})
	if attempts.Load() != 1 {
		t.Fatalf("attempts = %d", attempts.Load())
	}
	log := readLog(t, home)
	if !strings.Contains(log, `message="did not reach vibestd" harness=grok route=/api/hook/grok/guard session.id=ses_409 detail="http=409: protocol mismatch"`) {
		t.Fatalf("unexpected log: %s", log)
	}
}

func TestConnectionResetDoesNotRetry(t *testing.T) {
	home := testkit.TempDir(t)
	_, attempts := serve(t, listen(t, home), "")
	output := runHook(t, home, []string{"/api/hook/ready"}, map[string]string{"VIBEST_SESSION_ID": "ses_reset"}, "hello")
	if output.code != 1 || output.stderr != "vibest harness hook failed (ECONNRESET)\n" {
		t.Fatalf("output = %+v", output)
	}
	if attempts.Load() != 1 {
		t.Fatalf("attempts = %d", attempts.Load())
	}
	log := readLog(t, home)
	if !strings.Contains(log, `did not reach vibestd" harness=`) || !strings.Contains(log, `detail="ECONNRESET:`) {
		t.Fatalf("unexpected log: %s", log)
	}
}

func TestMissingRouteAndHelpExit2(t *testing.T) {
	home := testkit.TempDir(t)
	for _, args := range [][]string{{}, {"--help"}, {"api/hook/ready"}} {
		output := runHook(t, home, args, nil, "")
		assertOutput(t, output, hookOutput{2, "", "usage: vibest harness hook <route> [header: value]...\n"})
	}
}

func TestLossyUTF8ReplacesMaximalInvalidPrefixes(t *testing.T) {
	got := sock.LossyUTF8([]byte{'a', 0xE2, 0x82, 'b', 0xFF, 0xF0, 0x90, 0x80, 'c', 0xE2, 0x82, 0xAC})
	want := "a" + string(utf8RuneError) + "b" + string(utf8RuneError) + string(utf8RuneError) + "c" + string(rune(0x20AC))
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

const utf8RuneError = rune(0xFFFD)

func TestBusyBacklogIsRetriedOtherTimeoutsAreNot(t *testing.T) {
	dial := &net.OpError{Op: "dial", Net: "unix", Err: &os.SyscallError{Syscall: "connect", Err: syscall.EAGAIN}}
	if got := failure(sock.ClassifyIO(dial)); !got.retry {
		t.Fatalf("dial EAGAIN not retried: %+v", got)
	}
	if got := failure(&sock.RequestError{Kind: sock.Timeout}); got.retry || got.reason != "vibest harness hook failed (timeout)" {
		t.Fatalf("timeout retried: %+v", got)
	}
}
