package cli

import (
	"bufio"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

const mockAcceptTimeout = 30 * time.Second

func stubCLIScript() string {
	return "#!/bin/sh\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\n"
}

func stubCLIStdinScript() string {
	return stubCLIScript() + "printf 'STDIN:'\ncat\n"
}

func forbidCLIScript(sentinel string) string {
	return "#!/bin/sh\ntouch '" + sentinel + "'\nexit 99\n"
}

type mockStep struct {
	status string
	body   string
}

func reply(status, body string) *mockStep {
	return &mockStep{status: status, body: body}
}

func ok200(body string) *mockStep {
	return reply("200 OK", body)
}

type mockServer struct {
	listener net.Listener
	done     chan []testkit.Request
}

func (s *mockServer) wait(t testing.TB) []testkit.Request {
	t.Helper()
	captured := <-s.done
	_ = s.listener.Close()
	return captured
}

const mockProject = "prj_mock0000"

func spawnScriptedServer(t testing.TB, socket string, steps ...*mockStep) *mockServer {
	t.Helper()
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatalf("bind mock server socket: %v", err)
	}
	server := &mockServer{listener: listener, done: make(chan []testkit.Request, 1)}
	go func() {
		var captured []testkit.Request
		defer func() { server.done <- captured }()
		_ = listener.(*net.UnixListener).SetDeadline(time.Now().Add(mockAcceptTimeout))
		for _, step := range steps {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
			for strings.HasPrefix(request.Route, "/api/project/location?") {
				_ = testkit.WriteJSONResponse(conn, "200 OK", `{"projectId":"`+mockProject+`","directory":"/repo"}`)
				_ = conn.Close()
				if conn, err = listener.Accept(); err != nil {
					return
				}
				request, _ = testkit.ReadHTTPRequest(bufio.NewReader(conn))
			}
			captured = append(captured, request)
			if step != nil {
				_ = testkit.WriteJSONResponse(conn, step.status, step.body)
			}
			_ = conn.Close()
		}
	}()
	return server
}

func spawnOneShotServer(t testing.TB, socket, status, body string) *mockServer {
	t.Helper()
	return spawnScriptedServer(t, socket, reply(status, body))
}

func (s *mockServer) one(t testing.TB) testkit.Request {
	t.Helper()
	captured := s.wait(t)
	if len(captured) != 1 {
		t.Fatalf("want 1 request, got %d", len(captured))
	}
	return captured[0]
}

func hostEnv() []string {
	var env []string
	for _, entry := range os.Environ() {
		if !strings.HasPrefix(entry, "VIBEST_") {
			env = append(env, entry)
		}
	}
	return env
}

func baseCommand(vibestHome, stub, workdir string, args ...string) invocation {
	env := append(hostEnv(), "VIBEST_HOME="+vibestHome, "VIBEST_SERVER_EXEC="+stub)
	return invocation{bin: vibestBin, args: args, env: env, dir: workdir}
}

func (call invocation) with(env ...string) invocation {
	call.env = append(append([]string(nil), call.env...), env...)
	return call
}

func (call invocation) input(stdin []byte) invocation {
	call.stdin = stdin
	return call
}

func pingWith(version, caps string) string {
	return `{"protocol":` + sock.Protocol + `,"version":"` + version + `","capabilities":{` + caps + `}}`
}

func pingReply(requests bool) string {
	if requests {
		return pingWith("0.0.1", `"requests":true`)
	}
	return pingWith("0.0.1", `"requests":false`)
}

func fullPing() string {
	return pingWith("0.0.2-dev", `"requests":true,"events":true,"agents":true`)
}

type harness struct {
	dir      string
	home     string
	workdir  string
	sock     string
	stub     string
	sentinel string
}

func newHarness(t testing.TB, passthrough bool) *harness {
	t.Helper()
	dir := testkit.TempDir(t)
	return buildHarness(t, dir, dir, dir, passthrough)
}

func harnessWithHomeAndWorkdir(t testing.TB) *harness {
	t.Helper()
	dir := testkit.TempDir(t)
	home, workdir := filepath.Join(dir, "home"), filepath.Join(dir, "workdir")
	for _, path := range []string{home, workdir} {
		if err := os.MkdirAll(path, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return buildHarness(t, dir, home, workdir, false)
}

func buildHarness(t testing.TB, dir, home, workdir string, passthrough bool) *harness {
	t.Helper()
	h := &harness{dir: dir, home: home, workdir: workdir, sock: filepath.Join(home, "vibest.sock"), stub: filepath.Join(dir, "stub-cli"), sentinel: filepath.Join(dir, "cli-invoked")}
	script := forbidCLIScript(h.sentinel)
	if passthrough {
		script = stubCLIScript()
	}
	testkit.WriteExecutable(t, h.stub, script)
	return h
}

func (h *harness) cmd(args ...string) invocation {
	return baseCommand(h.home, h.stub, h.workdir, args...)
}

func (h *harness) run(t testing.TB, args []string, env ...string) outcome {
	t.Helper()
	return h.cmd(args...).with(env...).run(t)
}

func (h *harness) mockOne(t testing.TB, args []string, status, body string) (outcome, testkit.Request) {
	t.Helper()
	_ = os.Remove(h.sock)
	server := spawnOneShotServer(t, h.sock, status, body)
	out := h.run(t, args)
	return out, server.one(t)
}

func (h *harness) mockScript(t testing.TB, args []string, steps ...*mockStep) (outcome, []testkit.Request) {
	t.Helper()
	_ = os.Remove(h.sock)
	server := spawnScriptedServer(t, h.sock, steps...)
	out := h.run(t, args)
	return out, server.wait(t)
}

func (h *harness) sentinelRan() bool {
	_, err := os.Stat(h.sentinel)
	return err == nil
}

func isUUIDv4(text string) bool {
	if len(text) != 36 || text[8] != '-' || text[13] != '-' || text[14] != '4' || text[18] != '-' || text[23] != '-' || !strings.ContainsRune("89ab", rune(text[19])) {
		return false
	}
	for _, c := range text {
		if c != '-' && !(c >= '0' && c <= '9') && !(c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

func (h *harness) configCall(t *testing.T, args []string, status, body string) (outcome, testkit.Request) {
	t.Helper()
	out, requests := h.mockScript(t, args, ok200(pingWith("0.0.1", `"projectClone":true`)), reply(status, body))
	if len(requests) != 2 || requests[0].Route != "/api/server/ping" {
		t.Fatalf("want ping then one request, got %+v", requests)
	}
	return out, requests[1]
}

func configServe(t *testing.T, socket string, connections int, answer func(testkit.Request) (string, string, string)) chan []testkit.Request {
	t.Helper()
	_ = os.Remove(socket)
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan []testkit.Request, 1)
	go func() {
		defer listener.Close()
		var seen []testkit.Request
		defer func() { done <- seen }()
		_ = listener.(*net.UnixListener).SetDeadline(time.Now().Add(mockAcceptTimeout))
		for range connections {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
			seen = append(seen, request)
			status, contentType, body := answer(request)
			_ = testkit.WriteHTTP(conn, status, contentType, body)
			_ = conn.Close()
		}
	}()
	return done
}

func configField(t *testing.T, body string, path ...string) any {
	t.Helper()
	value, err := sock.ParseJSON([]byte(body))
	if err != nil {
		t.Fatalf("parse %q: %v", body, err)
	}
	for _, key := range path {
		entry, ok := value.(*sock.Object)
		if !ok {
			t.Fatalf("%q: no object at %q", body, key)
		}
		value, _ = entry.Get(key)
	}
	return value
}

func configJSON(t *testing.T, body string, path ...string) string {
	t.Helper()
	return sock.JSON(configField(t, body, path...))
}

func configWant(t *testing.T, got outcome, code int, stdout, stderr string) {
	t.Helper()
	if got.Code != code || got.Stdout != stdout || got.Stderr != stderr {
		t.Fatalf("got %+v, want code %d stdout %q stderr %q", got, code, stdout, stderr)
	}
}
