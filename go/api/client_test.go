package api

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/sock"
)

type capturedRequest struct {
	method  string
	target  string
	headers map[string]string
	body    []byte
	raw     string
}

func readRequest(conn net.Conn) (capturedRequest, error) {
	reader := bufio.NewReader(conn)
	var raw strings.Builder
	line, err := reader.ReadString('\n')
	if err != nil {
		return capturedRequest{}, err
	}
	raw.WriteString(line)
	parts := strings.SplitN(strings.TrimRight(line, "\r\n"), " ", 3)
	request := capturedRequest{method: parts[0], target: parts[1], headers: map[string]string{}}
	length := 0
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			return capturedRequest{}, err
		}
		raw.WriteString(line)
		trimmed := strings.TrimRight(line, "\r\n")
		if trimmed == "" {
			break
		}
		name, value, _ := strings.Cut(trimmed, ":")
		key := strings.ToLower(strings.TrimSpace(name))
		request.headers[key] = strings.TrimSpace(value)
		if key == "content-length" {
			length, _ = strconv.Atoi(request.headers[key])
		}
	}
	request.body = make([]byte, length)
	if _, err := io.ReadFull(reader, request.body); err != nil {
		return capturedRequest{}, err
	}
	raw.Write(request.body)
	request.raw = raw.String()
	return request, nil
}

func jsonResponse(status, body string) string {
	return fmt.Sprintf("HTTP/1.1 %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", status, len(body), body)
}

func chunk(data string) string {
	return fmt.Sprintf("%x\r\n%s\r\n", len(data), data)
}

func listen(t *testing.T) (string, net.Listener) {
	t.Helper()
	path := sock.SocketPathIn(shortTempDir(t))
	listener, err := net.Listen("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	return path, listener
}

func serve(t *testing.T, listener net.Listener, count int, handle func(net.Conn, capturedRequest)) <-chan []capturedRequest {
	t.Helper()
	done := make(chan []capturedRequest, 1)
	go func() {
		var captured []capturedRequest
		for range count {
			conn, err := listener.Accept()
			if err != nil {
				break
			}
			request, err := readRequest(conn)
			if err == nil {
				handle(conn, request)
				captured = append(captured, request)
			}
			conn.Close()
		}
		done <- captured
	}()
	return done
}

func ignore(call func() error) {
	_ = call()
}

func TestRequestBytesOnTheWire(t *testing.T) {
	path, listener := listen(t)
	done := serve(t, listener, 13, func(conn net.Conn, request capturedRequest) {
		if request.headers["accept"] == "text/event-stream" {
			io.WriteString(conn, "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n"+chunk("data: 1\n\n")+"0\r\n\r\n")
			return
		}
		io.WriteString(conn, "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 2\r\n\r\n{}")
	})
	caller := SessionHeaders("ses_1", new("prj_1"))
	caller.Directory = new("/tmp/a b")
	client := UnixWithHeaders(path, caller)
	var out any
	ignore(func() error { _, err := client.Ping(); return err })
	ignore(func() error { return client.GetJSON("/api/g", &out) })
	query := sock.NewObject().Set("a", "x y").Set("n", 1).Set("b", true).Set("z", nil).Set("arr", []any{1, "a"})
	ignore(func() error { return client.GetJSONQuery("/api/q", query, &out) })
	ignore(func() error { return client.PostJSON("/api/p", sock.NewObject().Set("k", Float(1)), &out) })
	ignore(func() error { return client.PostEmptyJSON("/api/pe", &out) })
	ignore(func() error { return client.PutJSON("/api/put", sock.NewObject(), &out) })
	ignore(func() error { return client.PatchJSON("/api/patch", []any{}, &out) })
	ignore(func() error { return client.DeleteJSON("/api/del", &out) })
	ignore(func() error {
		_, _, err := client.Call("POST", "/api/call", [][2]string{{"x", "a&b=c/é"}}, nil)
		return err
	})
	ignore(func() error { _, _, err := client.Call("GET", "/api/call2?pre=1", nil, nil); return err })
	ignore(func() error {
		_, _, err := client.Call("POST", "/api/call3", nil, sock.NewObject().Set("a", 1))
		return err
	})
	for _, open := range []func() (*SseStream, error){
		func() (*SseStream, error) { return client.GetSSE("/api/sse") },
		func() (*SseStream, error) { return client.PostSSE("/api/psse", sock.NewObject().Set("x", 1)) },
	} {
		stream, err := open()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := stream.Next(&out); err != nil {
			t.Fatal(err)
		}
		stream.Close()
	}
	var got strings.Builder
	for _, request := range <-done {
		got.WriteString("=====\n" + request.raw + "\n")
	}
	want, err := os.ReadFile("testdata/wire.txt")
	if err != nil {
		t.Fatal(err)
	}
	if got.String() != string(want) {
		t.Fatalf("request bytes differ:\n%s", got.String())
	}
}

func TestUnixSocketJSONPropagatesHeadersAndKeepsKeyOrder(t *testing.T) {
	path, listener := listen(t)
	done := serve(t, listener, 3, func(conn net.Conn, request capturedRequest) {
		switch request.method + " " + request.target {
		case "GET /api/server/ping":
			io.WriteString(conn, jsonResponse("200 OK", `{"protocol":40,"version":"0.0.2-dev","pid":42,"instance":"inst_a","capabilities":{"events":true}}`))
		case "POST /api/server/stop":
			var parsed ServerStopRequest
			if err := decodeInto(request.body, &parsed); err != nil {
				panic(err)
			}
			io.WriteString(conn, jsonResponse("200 OK", sock.JSON(ServerStopResponse{Instance: parsed.Instance})))
		case "GET /api/session/raw-order":
			io.WriteString(conn, jsonResponse("200 OK", `{"z":1,"a":2,"m":3}`))
		}
	})
	caller := SessionHeaders("ses_123", new("prj_456"))
	caller.Directory = new("/tmp/my repo/中文")
	client := UnixWithHeaders(path, caller)

	ping, err := client.Ping()
	if err != nil {
		t.Fatal(err)
	}
	if *ping.Protocol != Float(sock.ProtocolNumber()) || ping.Version != "0.0.2-dev" || *ping.Instance != "inst_a" {
		t.Fatalf("ping %+v", ping)
	}
	var stop ServerStopResponse
	if err := client.PostJSON(EndpointServerStop.Path, ServerStopRequest{Instance: "inst_a"}, &stop); err != nil || stop.Instance != "inst_a" {
		t.Fatalf("stop %+v %v", stop, err)
	}
	var raw any
	if err := client.GetJSON("/api/session/raw-order", &raw); err != nil {
		t.Fatal(err)
	}
	if sock.JSON(raw) != `{"z":1,"a":2,"m":3}` {
		t.Fatalf("raw %s", sock.JSON(raw))
	}
	captured := <-done
	if len(captured) != 3 {
		t.Fatalf("captured %d", len(captured))
	}
	want := map[string]string{
		sock.HeaderProtocol:  sock.Protocol,
		sock.HeaderSessionId: "ses_123",
		sock.HeaderProjectId: "prj_456",
		sock.HeaderDirectory: "/tmp/my repo/中文",
	}
	for _, request := range captured {
		for name, value := range want {
			if request.headers[name] != value {
				t.Errorf("%s = %q, want %q", name, request.headers[name], value)
			}
		}
	}
}

func TestStructuredAPIErrorsDecodeTaggedAndPlainResponses(t *testing.T) {
	path, listener := listen(t)
	responses := [][2]string{
		{"404 Not Found", `{"_tag":"SessionNotFound","sessionId":"ses_missing","message":"no session ses_missing"}`},
		{"409 Conflict", `{"_tag":"AmbiguousSession","prefix":"ses_a","matches":["ses_a1","ses_a2"],"message":"ses_a matches ses_a1, ses_a2","action":"Retry with more characters of the session id.","actionBy":"caller"}`},
		{"409 Conflict", `{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"mismatch","action":"vibest upgrade","method":"session.list","callerProtocol":"20"}`},
		{"409 Conflict", `{"_tag":"ServerBusy","blockers":[{"id":"ses_1","reason":"running"}],"message":"vibestd was not stopped; still in use by:\n  ses_1: running","action":"Let the listed work finish or stop it, then stop vibestd again.","actionBy":"user"}`},
		{"426 Upgrade Required", `{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"upgrade required","action":"vibest upgrade","method":"session.list","callerProtocol":"20"}`},
		{"500 Internal Server Error", `{"message":"boom"}`},
	}
	next := 0
	serve(t, listener, len(responses), func(conn net.Conn, _ capturedRequest) {
		io.WriteString(conn, jsonResponse(responses[next][0], responses[next][1]))
		next++
	})
	client := Unix(path)
	cases := []struct {
		status   int
		text     string
		rejected bool
	}{
		{404, "SessionNotFound: no session ses_missing", false},
		{409, "AmbiguousSession: ses_a matches ses_a1, ses_a2\nNext: Retry with more characters of the session id.", false},
		{409, "ProtocolRejected: mismatch\nNext: vibest upgrade", true},
		{409, "ServerBusy: vibestd was not stopped; still in use by:\n  ses_1: running\nNext (the user): Let the listed work finish or stop it, then stop vibestd again.", false},
		{426, "ProtocolRejected: upgrade required\nNext: vibest upgrade", true},
		{500, "boom", false},
	}
	for i, c := range cases {
		var out any
		err, ok := client.GetJSON(fmt.Sprintf("/api/e%d", i), &out).(*ApiError)
		if !ok {
			t.Fatalf("case %d: not an ApiError", i)
		}
		status, _ := err.StatusCode()
		if status != c.status || err.Error() != c.text || err.IsProtocolRejected() != c.rejected {
			t.Errorf("case %d: status %d text %q rejected %v", i, status, err.Error(), err.IsProtocolRejected())
		}
	}
}

func TestChunkedSSESkipsKeepaliveAndDecodesStoredEvents(t *testing.T) {
	path, listener := listen(t)
	done := serve(t, listener, 1, func(conn net.Conn, _ capturedRequest) {
		io.WriteString(conn, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n")
		io.WriteString(conn, chunk(": keep-alive\n\n"))
		time.Sleep(10 * time.Millisecond)
		first := "event: message\ndata: {\"eventId\":\"evt_1\",\"type\":\"project.added\",\"createdAt\":100,\"durable\":{\"aggregateId\":\"prj_1\",\"seq\":1,\"version\":1},\"data\":{\"ok\":true}}\n\n"
		io.WriteString(conn, chunk(first[:35]))
		time.Sleep(10 * time.Millisecond)
		io.WriteString(conn, chunk(first[35:]))
		io.WriteString(conn, chunk(": heartbeat\n\n"))
		io.WriteString(conn, chunk("data: {\"eventId\":\"evt_2\",\"type\":\"session.created\",\"createdAt\":200,\"durable\":{\"aggregateId\":\"ses_1\",\"seq\":2,\"version\":1},\"data\":{\"agent\":\"general\"}}\n\n"))
		io.WriteString(conn, chunk("event: "+EffectStreamFailureEvent+"\ndata: {\"_tag\":\"WatchLagged\",\"message\":\"consumer fell behind\"}\n\n"))
		io.WriteString(conn, "0\r\n\r\n")
	})
	stream, err := UnixWithHeaders(path, UserHeaders(new("prj_1"))).GetSSE(EndpointEventSubscribe.Path)
	if err != nil {
		t.Fatal(err)
	}
	var first StoredEvent
	if more, err := stream.Next(&first); !more || err != nil {
		t.Fatalf("first: %v %v", more, err)
	}
	if first.EventId != "evt_1" || first.Type != "project.added" || first.CreatedAt != 100 || first.Durable.AggregateId != "prj_1" || first.Durable.Seq != 1 || sock.JSON(first.Data) != `{"ok":true}` {
		t.Fatalf("first %+v", first)
	}
	var second StoredEvent
	if more, err := stream.Next(&second); !more || err != nil || second.EventId != "evt_2" || second.Type != "session.created" || second.Durable.Seq != 2 {
		t.Fatalf("second %+v %v %v", second, more, err)
	}
	var third StoredEvent
	more, err := stream.Next(&third)
	apiErr, ok := err.(*ApiError)
	if !more || !ok || apiErr.Kind != ErrSseFailure || apiErr.Tagged == nil || apiErr.Error() != "WatchLagged: consumer fell behind" {
		t.Fatalf("third %v %v", more, err)
	}
	if more, err := stream.Next(&third); more || err != nil {
		t.Fatalf("end %v %v", more, err)
	}
	request := (<-done)[0]
	if request.target != "/api/event" || request.headers["accept"] != "text/event-stream" {
		t.Fatalf("request %+v", request)
	}
}

func TestWithoutTimeoutWaitsBeyondAShortTimeout(t *testing.T) {
	path, listener := listen(t)
	done := serve(t, listener, 2, func(conn net.Conn, _ capturedRequest) {
		time.Sleep(120 * time.Millisecond)
		io.WriteString(conn, jsonResponse("200 OK", `{"ok":true}`))
	})
	short := Unix(path).WithTimeout(35 * time.Millisecond)
	var out any
	err := short.GetJSON("/api/slow", &out)
	if apiErr, ok := err.(*ApiError); !ok || !apiErr.IsTimeout() {
		t.Fatalf("short: %v", err)
	}
	if err := short.WithoutTimeout().GetJSON("/api/slow", &out); err != nil || sock.JSON(out) != `{"ok":true}` {
		t.Fatalf("unlimited: %v %s", err, sock.JSON(out))
	}
	<-done
}

func TestSSEHeaderWaitTimeoutIsATimeout(t *testing.T) {
	path, listener := listen(t)
	done := serve(t, listener, 1, func(net.Conn, capturedRequest) {
		time.Sleep(250 * time.Millisecond)
	})
	_, err := Unix(path).WithTimeout(50 * time.Millisecond).GetSSE(EndpointEventSubscribe.Path)
	apiErr, ok := err.(*ApiError)
	if !ok || !apiErr.IsTimeout() || apiErr.Kind != ErrTimeout || apiErr.Error() != "Timeout: timed out waiting for SSE response headers" {
		t.Fatalf("got %v", err)
	}
	<-done
}

func TestTransportErrorsReadLikeReqwest(t *testing.T) {
	path, listener := listen(t)
	serve(t, listener, 1, func(net.Conn, capturedRequest) {})
	var out any
	err := Unix(path+".missing").GetJSON("/api/x", &out).(*ApiError)
	if err.Error() != "HTTP transport error: error sending request for url (http://vibest/api/x)" || !err.IsConnectError() || err.IsTimeout() {
		t.Fatalf("missing: %v", err)
	}
	err = Unix(path).GetJSON("/api/close", &out).(*ApiError)
	if err.Error() != "HTTP transport error: error sending request for url (http://vibest/api/close)" || err.IsConnectError() {
		t.Fatalf("closed: %v", err)
	}
}

func TestDecodeErrorsReadLikeSerde(t *testing.T) {
	cases := map[string]string{
		"hello": "failed to decode JSON response for /api/x: expected value at line 1 column 1",
		"":      "failed to decode JSON response for /api/x: EOF while parsing a value at line 1 column 0",
		"{} {}": "failed to decode JSON response for /api/x: trailing characters at line 1 column 4",
	}
	for body, want := range cases {
		var out any
		err := decodeInto([]byte(body), &out)
		if got := decodeError("JSON response for /api/x", []byte(body), err).Error(); got != want {
			t.Errorf("%q: %s", body, got)
		}
	}
}

func TestEnsureServerReturnsAtOnceWhenRunning(t *testing.T) {
	path, listener := listen(t)
	serve(t, listener, 1, func(conn net.Conn, _ capturedRequest) {
		io.WriteString(conn, jsonResponse("200 OK", `{"protocol":40,"version":"0.0.2-dev","instance":"existing_inst"}`))
	})
	options := ServerOptionsForCommand(filepath.Dir(path), "/nonexistent/should-not-run", "vibest", nil)
	ping, err := EnsureServer(options)
	if err != nil || *ping.Instance != "existing_inst" {
		t.Fatalf("%+v %v", ping, err)
	}
}

func TestEnsureServerSpawnsDetachedWithArg0AndPolls(t *testing.T) {
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not on PATH")
	}
	dir := shortTempDir(t)
	script := filepath.Join(dir, "fake-vibestd.py")
	writeExecutable(t, script, `import os, socket, sys, time

home = os.environ["VIBEST_HOME"]
sock_path = os.path.join(home, "vibest.sock")
with open(os.path.join(home, "vibestd.json"), "w") as f:
    f.write(str(os.getpid()))

time.sleep(0.15)
if os.path.exists(sock_path):
    os.unlink(sock_path)
srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
srv.bind(sock_path)
srv.listen(5)
srv.settimeout(5.0)
body = b'{"protocol":40,"version":"0.0.2-dev","instance":"spawned_inst"}'
resp = (
    b"HTTP/1.1 200 OK\r\n"
    b"Content-Type: application/json\r\n"
    + f"Content-Length: {len(body)}\r\n".encode()
    + b"Connection: close\r\n\r\n"
    + body
)
try:
    conn, _ = srv.accept()
    conn.recv(4096)
    conn.sendall(resp)
    conn.close()
finally:
    srv.close()
`)
	command := fmt.Sprintf("ps -p $$ -o command= > \"$VIBEST_HOME/vibestd.ps\"; exec %s %q \"$@\"", python, script)
	options := ServerOptionsForCommand(dir, "/bin/sh", "/canonical/bin/vibest", []string{"-c", command, "/canonical/bin/vibest"})
	options.Timeout = 5 * time.Second
	options.PollInterval = 50 * time.Millisecond
	ping, err := EnsureServer(options)
	if err != nil || *ping.Instance != "spawned_inst" {
		t.Fatalf("%+v %v", ping, err)
	}
	psLine, err := os.ReadFile(filepath.Join(dir, "vibestd.ps"))
	if err != nil || !strings.HasPrefix(strings.TrimSpace(string(psLine)), "/canonical/bin/vibest") {
		t.Fatalf("ps line %q %v", psLine, err)
	}
	if pidText, err := os.ReadFile(filepath.Join(dir, "vibestd.json")); err == nil {
		if pid, err := strconv.Atoi(strings.TrimSpace(string(pidText))); err == nil {
			_ = syscall.Kill(pid, syscall.SIGKILL)
		}
	}
}

func TestEnsureServerSurfacesTaggedLogLineWhenChildExits(t *testing.T) {
	dir := shortTempDir(t)
	script := filepath.Join(dir, "failing-vibestd.sh")
	writeExecutable(t, script, "#!/bin/sh\necho 'MigrationFailed: catalog schema too old' >&2\nexit 1\n")
	options := ServerOptionsForCommand(dir, script, "/canonical/bin/vibest", nil)
	options.Timeout = 30 * time.Second
	options.PollInterval = 30 * time.Millisecond
	_, err := EnsureServer(options)
	if err == nil || err.Error() != "ServerUnavailable: MigrationFailed: catalog schema too old" {
		t.Fatalf("got %v", err)
	}
	if !err.(*ApiError).Exited {
		t.Fatal("exited not set")
	}
}

func TestResolveVibestdPrefersOverrideThenLibexecThenSibling(t *testing.T) {
	dir := t.TempDir()
	binDir := filepath.Join(dir, "pkg", "bin")
	libexecDir := filepath.Join(dir, "pkg", "libexec")
	for _, d := range []string{binDir, libexecDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	selfExe := filepath.Join(binDir, "vibest")
	packaged := filepath.Join(libexecDir, "vibestd")
	sibling := filepath.Join(binDir, "vibestd")
	explicit := filepath.Join(dir, "override-vibestd")
	for _, f := range []string{selfExe, sibling, explicit} {
		if err := os.WriteFile(f, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if got, _ := ResolveVibestdExecFrom(selfExe, explicit); got != explicit {
		t.Fatalf("override: %s", got)
	}
	if got, _ := ResolveVibestdExecFrom(selfExe, ""); got != sibling {
		t.Fatalf("sibling: %s", got)
	}
	if err := os.WriteFile(packaged, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if got, _ := ResolveVibestdExecFrom(selfExe, ""); got != packaged {
		t.Fatalf("packaged: %s", got)
	}
	missing := filepath.Join(dir, "missing-server")
	if _, err := ResolveVibestdExecFrom(selfExe, missing); err == nil || err.Error() != "could not find vibestd (searched: "+missing+")" {
		t.Fatalf("missing: %v", err)
	}
	os.Remove(packaged)
	os.Remove(sibling)
	_, err := ResolveVibestdExecFrom(selfExe, "")
	if err == nil || err.Error() != "could not find vibestd (searched: "+packaged+", "+sibling+"); reinstall vibest or run pnpm build" {
		t.Fatalf("none: %v", err)
	}
}

func shortTempDir(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "vibest-api-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	return dir
}

func writeExecutable(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
		t.Fatal(err)
	}
}
