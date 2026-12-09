package connect

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/internal/testkit"
)

type wireFrame struct {
	kind     byte
	streamID uint32
	payload  []byte
}

func readWireFrame(t *testing.T, r io.Reader) wireFrame {
	t.Helper()
	header := make([]byte, headerBytes)
	if _, err := io.ReadFull(r, header); err != nil {
		t.Fatalf("read frame header: %v", err)
	}
	payload := make([]byte, binary.BigEndian.Uint32(header[5:9]))
	if _, err := io.ReadFull(r, payload); err != nil {
		t.Fatalf("read frame payload: %v", err)
	}
	return wireFrame{header[0], binary.BigEndian.Uint32(header[1:5]), payload}
}

func useHome(t *testing.T) string {
	home := testkit.TempDir(t)
	t.Setenv("VIBEST_HOME", home)
	t.Setenv("VIBEST_SESSION_ID", "")
	return home
}

type running struct {
	stdin  *os.File
	stdout *os.File
	done   chan error
}

func startRun(t *testing.T) *running {
	stdinR, stdinW, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	stdoutR, stdoutW, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	r := &running{stdin: stdinW, stdout: stdoutR, done: make(chan error, 1)}
	go func() {
		err := Run(stdinR, stdoutW)
		stdoutW.Close()
		r.done <- err
	}()
	t.Cleanup(func() {
		stdinW.Close()
		stdoutR.Close()
	})
	return r
}

func (r *running) wait(t *testing.T, label string) error {
	t.Helper()
	select {
	case err := <-r.done:
		return err
	case <-time.After(2 * time.Second):
		t.Fatal(label)
		return nil
	}
}

type testPipe struct {
	*running
	t    *testing.T
	home string
}

type connHandler func(conn *net.UnixConn, stop <-chan struct{})

func startPipe(t *testing.T, handler connHandler) *testPipe {
	home := useHome(t)
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: filepath.Join(home, "vibest.sock"), Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	stop := make(chan struct{})
	go func() {
		probe, err := listener.AcceptUnix()
		if err != nil {
			return
		}
		probe.Close()
		for {
			conn, err := listener.AcceptUnix()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				handler(conn, stop)
			}()
		}
	}()
	t.Cleanup(func() {
		close(stop)
		listener.Close()
	})
	p := &testPipe{running: startRun(t), t: t, home: home}
	magic := make([]byte, len(pipeMagic))
	if _, err := io.ReadFull(p.stdout, magic); err != nil || !bytes.Equal(magic, pipeMagic) {
		t.Fatalf("magic %q %v", magic, err)
	}
	p.write(pipeMagic)
	return p
}

type httpRequest struct {
	method  string
	path    string
	headers map[string]string
	body    []byte
}

func readHTTPRequest(conn net.Conn) (*httpRequest, bool) {
	reader := bufio.NewReader(conn)
	line, err := reader.ReadString('\n')
	parts := strings.Fields(line)
	if err != nil || len(parts) < 2 {
		return nil, false
	}
	req := &httpRequest{method: parts[0], path: parts[1], headers: map[string]string{}}
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			return nil, false
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}
		if name, value, ok := strings.Cut(line, ":"); ok {
			req.headers[strings.ToLower(strings.TrimSpace(name))] = strings.TrimSpace(value)
		}
	}
	if strings.Contains(strings.ToLower(req.headers["transfer-encoding"]), "chunked") {
		for {
			sizeLine, err := reader.ReadString('\n')
			if err != nil {
				return nil, false
			}
			size, err := strconv.ParseUint(strings.TrimSpace(sizeLine), 16, 64)
			if err != nil {
				return nil, false
			}
			if size == 0 {
				_, _ = reader.ReadString('\n')
				break
			}
			chunk := make([]byte, size+2)
			if _, err := io.ReadFull(reader, chunk); err != nil {
				return nil, false
			}
			req.body = append(req.body, chunk[:size]...)
		}
	} else if length, err := strconv.Atoi(req.headers["content-length"]); err == nil && length > 0 {
		req.body = make([]byte, length)
		if _, err := io.ReadFull(reader, req.body); err != nil {
			return nil, false
		}
	}
	return req, true
}

func startHTTPPipe(t *testing.T, handler func(req *httpRequest, conn *net.UnixConn, stop <-chan struct{})) *testPipe {
	return startPipe(t, func(conn *net.UnixConn, stop <-chan struct{}) {
		if req, ok := readHTTPRequest(conn); ok {
			handler(req, conn, stop)
		}
	})
}

func (p *testPipe) write(data []byte) {
	if _, err := p.stdin.Write(data); err != nil {
		p.t.Fatalf("write stdin: %v", err)
	}
}

func (p *testPipe) sendFrame(kind byte, streamID uint32, payload []byte) {
	p.write(encodeFrame(kind, streamID, payload))
}

func (p *testPipe) sendReqEnd(streamID uint32, head string) {
	p.sendFrame(frameReqHead, streamID, []byte(head))
	p.sendFrame(frameReqEnd, streamID, nil)
}

func (p *testPipe) readFrame() wireFrame {
	p.t.Helper()
	return readWireFrame(p.t, p.stdout)
}

func (p *testPipe) expectFrame(kind byte, streamID uint32) wireFrame {
	p.t.Helper()
	got := p.readFrame()
	if got.kind != kind || got.streamID != streamID {
		p.t.Fatalf("got frame %d/%d %q, want %d/%d", got.kind, got.streamID, got.payload, kind, streamID)
	}
	return got
}

func (p *testPipe) readResponseBody(streamID uint32) (string, []byte) {
	p.t.Helper()
	head := p.expectFrame(frameResHead, streamID)
	var body []byte
	for {
		got := p.readFrame()
		if got.streamID != streamID {
			p.t.Fatalf("frame for stream %d", got.streamID)
		}
		switch got.kind {
		case frameResData:
			body = append(body, got.payload...)
		case frameResEnd:
			return string(head.payload), body
		default:
			p.t.Fatalf("unexpected frame %d", got.kind)
		}
	}
}

func (p *testPipe) pingPong() {
	p.t.Helper()
	p.sendFrame(framePing, 0, nil)
	if got := p.expectFrame(framePong, 0); len(got.payload) != 0 {
		p.t.Fatalf("pong payload %q", got.payload)
	}
}

func (p *testPipe) finishZero() {
	p.t.Helper()
	p.stdin.Close()
	if err := p.wait(p.t, "connect hung on EOF"); err != nil {
		p.t.Fatalf("exit with error: %v", err)
	}
}

func waitUntil(condition func() bool) bool {
	deadline := time.Now().Add(2 * time.Second)
	for !condition() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	return condition()
}

func expectUnavailable(t *testing.T, errno syscall.Errno, text string) {
	var stdout bytes.Buffer
	err := Run(strings.NewReader(""), &stdout)
	var connectErr *Error
	if !errors.As(err, &connectErr) || connectErr.Kind != ServerUnavailable || !errors.Is(err, errno) {
		t.Fatalf("expected ServerUnavailable(%v), got %v", errno, err)
	}
	if err.Error() != text {
		t.Fatalf("message %q", err.Error())
	}
	if stdout.Len() != 0 {
		t.Fatalf("stdout %q", stdout.Bytes())
	}
}

func TestMissingSocketReturnsServerUnavailableWithoutStdout(t *testing.T) {
	useHome(t)
	expectUnavailable(t, syscall.ENOENT, "vibestd unavailable: No such file or directory (os error 2)")
}

func TestStaleSocketReturnsServerUnavailableWithoutStdout(t *testing.T) {
	home := useHome(t)
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: filepath.Join(home, "vibest.sock"), Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	listener.SetUnlinkOnClose(false)
	listener.Close()
	expectUnavailable(t, syscall.ECONNREFUSED, fmt.Sprintf("vibestd unavailable: Connection refused (os error %d)", int(syscall.ECONNREFUSED)))
}

func TestAgentSessionEnvIsRefusedWithoutStdout(t *testing.T) {
	useHome(t)
	t.Setenv("VIBEST_SESSION_ID", "ses_agent_123")
	var stdout bytes.Buffer
	err := Run(strings.NewReader(""), &stdout)
	want := "Forbidden: an agent may not run vibest connect. This shell carries agent session ses_agent_123\nNext (the user): Ask the user to run `vibest connect`. If you are the user, run it as `env -u VIBEST_SESSION_ID vibest connect`, or open a terminal that was not started from an agent."
	if err == nil || err.Error() != want || stdout.Len() != 0 {
		t.Fatalf("err %v stdout %q", err, stdout.Bytes())
	}
}

func TestHandshakePingPongAndIncompatibleMagic(t *testing.T) {
	p := startPipe(t, func(*net.UnixConn, <-chan struct{}) {})
	p.pingPong()

	var stdout bytes.Buffer
	err := Run(strings.NewReader("{\"jsonrpc\":\"2.0\"}\n"), &stdout)
	if err == nil || err.Error() != "incompatible peer magic" || !bytes.Equal(stdout.Bytes(), pipeMagic) {
		t.Fatalf("err %v stdout %q", err, stdout.Bytes())
	}

	p.finishZero()
}

func TestRoundTripsMultiKBBinaryPostFixedLengthHeadAnd204(t *testing.T) {
	p := startHTTPPipe(t, func(req *httpRequest, conn *net.UnixConn, _ <-chan struct{}) {
		switch req.method + " " + req.path {
		case "POST /api/echo?x=1":
			fmt.Fprintf(conn, "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nX-Echo-Header: %s\r\nContent-Length: %d\r\nConnection: close\r\n\r\n", req.headers["x-custom"], len(req.body))
			conn.Write(req.body)
		case "POST /api/fixed":
			cl, ok := req.headers["content-length"]
			if !ok {
				cl = "none"
			}
			_, te := req.headers["transfer-encoding"]
			reply := fmt.Sprintf("cl=%s;te=%t;body=%s", cl, te, req.body)
			fmt.Fprintf(conn, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n%s", len(reply), reply)
		case "GET /api/empty":
			conn.Write([]byte("HTTP/1.1 204 No Content\r\n\r\n"))
		case "HEAD /api/meta":
			conn.Write([]byte("HTTP/1.1 200 OK\r\nContent-Length: 9999\r\nX-Meta: yes\r\n\r\n"))
		default:
			conn.Write([]byte("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"))
		}
	})

	binaryPayload := make([]byte, 131072)
	for i := range binaryPayload {
		binaryPayload[i] = byte(i % 256)
	}
	p.sendFrame(frameReqHead, 1, []byte(`{"method":"POST","path":"/api/echo?x=1","headers":[["x-custom","alpha"],["content-type","application/octet-stream"]]}`))
	for start := 0; start < len(binaryPayload); start += 25000 {
		p.sendFrame(frameReqData, 1, binaryPayload[start:min(start+25000, len(binaryPayload))])
	}
	p.sendFrame(frameReqEnd, 1, nil)
	head1, echoed := p.readResponseBody(1)
	if !strings.Contains(head1, `"status":200`) || !strings.Contains(head1, `["x-echo-header","alpha"]`) || !bytes.Equal(echoed, binaryPayload) {
		t.Fatalf("head %s, %d bytes echoed", head1, len(echoed))
	}

	p.sendFrame(frameReqHead, 2, []byte(`{"method":"POST","path":"/api/fixed","headers":[["content-length","11"]]}`))
	p.sendFrame(frameReqData, 2, []byte("hello world"))
	p.sendFrame(frameReqEnd, 2, nil)
	if _, body := p.readResponseBody(2); string(body) != "cl=11;te=false;body=hello world" {
		t.Fatalf("fixed body %q", body)
	}

	p.sendReqEnd(3, `{"method":"GET","path":"/api/empty","headers":[]}`)
	if head, body := p.readResponseBody(3); !strings.Contains(head, `"status":204`) || len(body) != 0 {
		t.Fatalf("204 head %s body %q", head, body)
	}

	p.sendReqEnd(4, `{"method":"HEAD","path":"/api/meta","headers":[]}`)
	if head, body := p.readResponseBody(4); !strings.Contains(head, `["x-meta","yes"]`) || len(body) != 0 {
		t.Fatalf("HEAD head %s body %q", head, body)
	}

	p.finishZero()
}

func TestStreamsChunkedSSEIncrementallyAndMultiplexesConcurrentStreams(t *testing.T) {
	release := make(chan struct{})
	p := startHTTPPipe(t, func(req *httpRequest, conn *net.UnixConn, _ <-chan struct{}) {
		switch req.path {
		case "/api/events":
			conn.Write([]byte("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\nd\r\ndata: first\n\n\r\n"))
			select {
			case <-release:
			case <-time.After(5 * time.Second):
			}
			conn.Write([]byte("e\r\ndata: second\n\n\r\n0\r\n\r\n"))
		case "/api/fast":
			conn.Write([]byte("HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\nfast-ok"))
		}
	})

	p.sendReqEnd(1, `{"method":"GET","path":"/api/events","headers":[]}`)
	if head := p.expectFrame(frameResHead, 1); !strings.Contains(string(head.payload), "text/event-stream") {
		t.Fatalf("head %s", head.payload)
	}
	if chunk := p.expectFrame(frameResData, 1); string(chunk.payload) != "data: first\n\n" {
		t.Fatalf("chunk %q", chunk.payload)
	}

	p.sendFrame(framePing, 0, nil)
	p.sendReqEnd(2, `{"method":"GET","path":"/api/fast","headers":[]}`)
	gotPong, fastEnded := false, false
	var fastBody []byte
	for !gotPong || !fastEnded {
		got := p.readFrame()
		switch {
		case got.kind == framePong && got.streamID == 0:
			gotPong = true
		case got.kind == frameResHead && got.streamID == 2:
		case got.kind == frameResData && got.streamID == 2:
			fastBody = append(fastBody, got.payload...)
		case got.kind == frameResEnd && got.streamID == 2:
			fastEnded = true
		default:
			t.Fatalf("unexpected frame while sse paused: %d/%d", got.kind, got.streamID)
		}
	}
	if string(fastBody) != "fast-ok" {
		t.Fatalf("fast body %q", fastBody)
	}

	close(release)
	if chunk := p.expectFrame(frameResData, 1); string(chunk.payload) != "data: second\n\n" {
		t.Fatalf("chunk %q", chunk.payload)
	}
	if end := p.expectFrame(frameResEnd, 1); len(end.payload) != 0 {
		t.Fatalf("end payload %q", end.payload)
	}

	p.finishZero()
}

func TestFrameRSTCancelsActiveStreamAndStdinEOFExitsCleanly(t *testing.T) {
	var disconnected atomic.Int32
	p := startHTTPPipe(t, func(_ *httpRequest, conn *net.UnixConn, stop <-chan struct{}) {
		conn.Write([]byte("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\nb\r\ndata: open\n\r\n"))
		probe := make([]byte, 1)
		for {
			select {
			case <-stop:
				return
			default:
			}
			conn.SetReadDeadline(time.Now().Add(50 * time.Millisecond))
			_, err := conn.Read(probe)
			var netErr net.Error
			if err != nil && !(errors.As(err, &netErr) && netErr.Timeout()) {
				disconnected.Add(1)
				return
			}
		}
	})

	p.sendReqEnd(1, `{"method":"GET","path":"/api/stream","headers":[]}`)
	p.expectFrame(frameResHead, 1)
	if got := p.expectFrame(frameResData, 1); string(got.payload) != "data: open\n" {
		t.Fatalf("data %q", got.payload)
	}

	p.sendFrame(frameRST, 1, nil)
	p.pingPong()
	if !waitUntil(func() bool { return disconnected.Load() >= 1 }) || disconnected.Load() != 1 {
		t.Fatalf("disconnected %d", disconnected.Load())
	}

	p.sendReqEnd(2, `{"method":"GET","path":"/api/stream","headers":[]}`)
	p.expectFrame(frameResHead, 2)
	p.expectFrame(frameResData, 2)

	p.finishZero()
	if !waitUntil(func() bool { return disconnected.Load() >= 2 }) || disconnected.Load() != 2 {
		t.Fatalf("disconnected %d", disconnected.Load())
	}
}

func TestMalformedReqHeadAndSmugglingHeadersReturnRSTWithoutKillingPipe(t *testing.T) {
	var requestsSeen atomic.Int32
	p := startHTTPPipe(t, func(*httpRequest, *net.UnixConn, <-chan struct{}) {
		requestsSeen.Add(1)
	})

	cases := []string{
		"{not valid json",
		`{"method":"GET BAD","path":"/","headers":[]}`,
		`{"method":"GET","path":"/a","headers":[["bad name","v"]]}`,
		`{"method":"GET","path":"/a","headers":[["x-test","v\r\nX-Injected: 1"]]}`,
		`{"method":"GET","path":"/a","headers":[["x-test","v\u0000nul"]]}`,
		`{"method":"POST","path":"/a","headers":[["content-length","5"],["transfer-encoding","chunked"]]}`,
		`{"method":"GET","path":"/a","headers":[["host","a"],["Host","b"]]}`,
		`{"method":"POST","path":"/a","headers":[["content-length","notanumber"]]}`,
	}
	for i, payload := range cases {
		p.sendFrame(frameReqHead, uint32(i+1), []byte(payload))
	}
	p.sendFrame(framePing, 0, nil)
	for i := range cases {
		if got := p.expectFrame(frameRST, uint32(i+1)); string(got.payload) != "malformed request head" {
			t.Fatalf("rst payload %q", got.payload)
		}
	}
	p.expectFrame(framePong, 0)
	if requestsSeen.Load() != 0 {
		t.Fatalf("requests seen %d", requestsSeen.Load())
	}

	p.finishZero()
}

func TestStalledLargePostDoesNotBlockPingOrRSTCancellation(t *testing.T) {
	p := startPipe(t, func(_ *net.UnixConn, stop <-chan struct{}) { <-stop })

	p.sendFrame(frameReqHead, 1, []byte(`{"method":"POST","path":"/api/stall","headers":[]}`))
	p.sendFrame(frameReqData, 1, bytes.Repeat([]byte{0x55}, 256*1024))
	p.sendFrame(framePing, 0, nil)

	pongs := make(chan wireFrame, 2)
	go func() {
		for range 2 {
			header := make([]byte, headerBytes)
			if _, err := io.ReadFull(p.stdout, header); err != nil {
				return
			}
			pongs <- wireFrame{header[0], binary.BigEndian.Uint32(header[1:5]), nil}
		}
	}()
	expectPong := func(label string) {
		select {
		case got := <-pongs:
			if got.kind != framePong || got.streamID != 0 {
				t.Fatalf("%s: got %d/%d", label, got.kind, got.streamID)
			}
		case <-time.After(2 * time.Second):
			t.Fatal(label)
		}
	}
	expectPong("FRAME_PONG must not be blocked by stalled upstream POST")

	p.sendFrame(frameRST, 1, nil)
	p.sendFrame(framePing, 0, nil)
	expectPong("FRAME_PONG after FRAME_RST")

	p.finishZero()
}

func TestClosingStdoutWithOpenStdinDuringSSEExitsPromptly(t *testing.T) {
	p := startHTTPPipe(t, func(_ *httpRequest, conn *net.UnixConn, stop <-chan struct{}) {
		conn.Write([]byte("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n"))
		for {
			select {
			case <-stop:
				return
			default:
			}
			if _, err := conn.Write([]byte("b\r\ndata: tick\n\r\n")); err != nil {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
	})

	p.sendReqEnd(1, `{"method":"GET","path":"/api/sse","headers":[]}`)
	p.expectFrame(frameResHead, 1)
	p.expectFrame(frameResData, 1)

	p.stdout.Close()
	if err := p.wait(t, "connect hung on stdout BrokenPipe while stdin remained open"); err != nil {
		t.Fatalf("exit with error: %v", err)
	}
}

func TestEarlyUpstreamCloseBeforeReqEndRecoversAndKeepsPipeHealthy(t *testing.T) {
	var count atomic.Int32
	p := startPipe(t, func(conn *net.UnixConn, _ <-chan struct{}) {
		if count.Add(1)%2 == 1 {
			conn.Write([]byte("HTTP/1.1 413 Payload Too Large\r\nContent-Length: 4\r\nConnection: close\r\n\r\nfull"))
		}
	})

	for sid := uint32(1); sid <= 20; sid++ {
		p.sendFrame(frameReqHead, sid, []byte(`{"method":"POST","path":"/api/upload","headers":[]}`))
		got := p.readFrame()
		if got.streamID != sid {
			t.Fatalf("stream %d, want %d", got.streamID, sid)
		}
		if got.kind != frameResHead {
			if got.kind != frameRST {
				t.Fatalf("frame %d", got.kind)
			}
			continue
		}
		if !strings.Contains(string(got.payload), `"status":413`) {
			t.Fatalf("head %s", got.payload)
		}
		if data := p.expectFrame(frameResData, sid); string(data.payload) != "full" {
			t.Fatalf("data %q", data.payload)
		}
		p.expectFrame(frameResEnd, sid)
	}

	p.pingPong()
	p.finishZero()
}

func TestHandles100Continue304NotModifiedAndEOFDelimitedBodies(t *testing.T) {
	p := startHTTPPipe(t, func(req *httpRequest, conn *net.UnixConn, _ <-chan struct{}) {
		switch req.path {
		case "/api/continue":
			conn.Write([]byte("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\ndone"))
		case "/api/not-modified":
			conn.Write([]byte("HTTP/1.1 304 Not Modified\r\nETag: \"v1\"\r\n\r\n"))
		case "/api/eof-body":
			conn.Write([]byte("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nuntil-close"))
		}
	})

	p.sendReqEnd(1, `{"method":"POST","path":"/api/continue","headers":[]}`)
	if head, body := p.readResponseBody(1); !strings.Contains(head, `"status":200`) || string(body) != "done" {
		t.Fatalf("continue %s %q", head, body)
	}
	p.sendReqEnd(2, `{"method":"GET","path":"/api/not-modified","headers":[]}`)
	if head, body := p.readResponseBody(2); !strings.Contains(head, `"status":304`) || len(body) != 0 {
		t.Fatalf("304 %s %q", head, body)
	}
	p.sendReqEnd(3, `{"method":"GET","path":"/api/eof-body","headers":[]}`)
	if head, body := p.readResponseBody(3); !strings.Contains(head, `"status":200`) || string(body) != "until-close" {
		t.Fatalf("eof body %s %q", head, body)
	}

	p.finishZero()
}
