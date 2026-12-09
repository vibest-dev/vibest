package connect

import (
	"errors"
	"io"
	"net"
	"os"
	"os/signal"
	"sync"
	"sync/atomic"
	"syscall"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

const stdinBufferBytes = 16384

var malformedReqHead = []byte("malformed request head")

type ErrorKind int

const (
	AgentForbidden ErrorKind = iota
	ServerUnavailable
	IncompatiblePeerMagic
	IOError
)

type Error struct {
	Kind      ErrorKind
	SessionID string
	Err       error
}

func (e *Error) Error() string {
	switch e.Kind {
	case AgentForbidden:
		return (&api.TaggedError{Tag: "Forbidden", Message: "an agent may not run vibest connect. This shell carries agent session " + e.SessionID, Action: "Ask the user to run `vibest connect`. If you are the user, run it as `env -u VIBEST_SESSION_ID vibest connect`, or open a terminal that was not started from an agent.", ActionBy: "user"}).Error()
	case ServerUnavailable:
		return "vibestd unavailable: " + sock.OSErrorText(e.Err)
	case IncompatiblePeerMagic:
		return "incompatible peer magic"
	}
	return sock.OSErrorText(e.Err)
}

func (e *Error) Unwrap() error {
	return e.Err
}

func Run(stdin io.Reader, stdout io.Writer) error {
	if sessionID, ok := sock.AgentSessionFromEnv(); ok {
		return &Error{Kind: AgentForbidden, SessionID: sessionID}
	}
	signal.Notify(make(chan os.Signal, 1), syscall.SIGPIPE)
	return ServePipe(sock.SocketPathIn(sock.VibestHome()), stdin, stdout)
}

func probeSocket(socketPath string) error {
	conn, err := net.Dial("unix", socketPath)
	if err == nil {
		conn.Close()
		return nil
	}
	if errors.Is(err, syscall.ENOENT) || errors.Is(err, syscall.ECONNREFUSED) {
		return &Error{Kind: ServerUnavailable, Err: err}
	}
	return &Error{Kind: IOError, Err: err}
}

type event struct {
	chunk []byte
	err   error
	eof   bool
}

type pipe struct {
	socketPath string
	stdoutMu   sync.Mutex
	stdout     io.Writer
	fatal      error
	stopped    atomic.Bool
	stoppedCh  chan struct{}
	activeMu   sync.Mutex
	active     map[uint32]*activeStream
	nextToken  uint64
	workers    sync.WaitGroup
}

func ServePipe(socketPath string, stdin io.Reader, stdout io.Writer) error {
	if err := probeSocket(socketPath); err != nil {
		return err
	}
	p := &pipe{socketPath: socketPath, stdout: stdout, stoppedCh: make(chan struct{}), active: map[uint32]*activeStream{}, nextToken: 1}
	if !p.writeBytes(pipeMagic) {
		return p.takeFatal()
	}
	events := make(chan event)
	go readStdin(stdin, events, p.stoppedCh)
	outcome := p.loop(events)
	p.abortAll()
	p.workers.Wait()
	if outcome == nil {
		return p.takeFatal()
	}
	return outcome
}

func readStdin(stdin io.Reader, events chan<- event, stopped <-chan struct{}) {
	buffer := make([]byte, stdinBufferBytes)
	for {
		count, err := stdin.Read(buffer)
		var next event
		switch {
		case count > 0:
			next = event{chunk: append([]byte(nil), buffer[:count]...)}
		case errors.Is(err, io.EOF):
			next = event{eof: true}
		case err != nil:
			next = event{err: err}
		default:
			continue
		}
		select {
		case events <- next:
		case <-stopped:
			return
		}
		if next.chunk == nil {
			return
		}
	}
}

func (p *pipe) loop(events <-chan event) error {
	var parser frameParser
	for {
		var next event
		select {
		case <-p.stoppedCh:
			return nil
		case next = <-events:
		}
		if p.stopped.Load() || next.eof {
			return nil
		}
		if next.err != nil {
			return &Error{Kind: IOError, Err: next.err}
		}
		status, frames := parser.push(next.chunk)
		if status == magicMismatch {
			return &Error{Kind: IncompatiblePeerMagic}
		}
		for _, f := range frames {
			if p.stopped.Load() {
				break
			}
			p.handleFrame(f)
		}
	}
}

func (p *pipe) takeFatal() error {
	p.stdoutMu.Lock()
	defer p.stdoutMu.Unlock()
	err := p.fatal
	p.fatal = nil
	if err == nil {
		return nil
	}
	return &Error{Kind: IOError, Err: err}
}

func (p *pipe) writeBytes(data []byte) bool {
	if p.stopped.Load() {
		return false
	}
	p.stdoutMu.Lock()
	if p.stopped.Load() {
		p.stdoutMu.Unlock()
		return false
	}
	_, err := p.stdout.Write(data)
	if err == nil {
		p.stdoutMu.Unlock()
		return true
	}
	if !errors.Is(err, syscall.EPIPE) && p.fatal == nil {
		p.fatal = err
	}
	p.stdoutMu.Unlock()
	p.abortAll()
	return false
}

func (p *pipe) writeFrame(kind byte, streamID uint32, payload []byte) bool {
	return p.writeBytes(encodeFrame(kind, streamID, payload))
}

func (p *pipe) abortAll() {
	p.stdoutMu.Lock()
	if !p.stopped.Swap(true) {
		close(p.stoppedCh)
	}
	p.stdoutMu.Unlock()
	p.activeMu.Lock()
	entries := p.active
	p.active = map[uint32]*activeStream{}
	p.activeMu.Unlock()
	for _, entry := range entries {
		entry.abort()
	}
}

func (p *pipe) handleFrame(f frame) {
	switch f.kind {
	case framePing:
		p.writeFrame(framePong, 0, nil)
	case frameReqHead:
		p.openStream(f)
	case frameReqData:
		p.activeMu.Lock()
		if entry := p.active[f.streamID]; entry != nil {
			entry.queue.push(f.payload)
		}
		p.activeMu.Unlock()
	case frameReqEnd:
		p.activeMu.Lock()
		if entry := p.active[f.streamID]; entry != nil {
			entry.queue.end()
		}
		p.activeMu.Unlock()
	case frameRST:
		p.activeMu.Lock()
		entry := p.active[f.streamID]
		delete(p.active, f.streamID)
		p.activeMu.Unlock()
		if entry != nil {
			entry.abort()
		}
	}
}

func (p *pipe) openStream(f frame) {
	decoded, ok := decodeReqHead(f.payload)
	var head *validatedRequestHead
	if ok {
		head, ok = validateRequestHead(decoded)
	}
	if !ok {
		p.writeFrame(frameRST, f.streamID, malformedReqHead)
		return
	}
	conn, err := net.Dial("unix", p.socketPath)
	if err != nil {
		p.writeFrame(frameRST, f.streamID, []byte(sock.OSErrorText(err)))
		return
	}
	entry := &activeStream{token: p.nextToken, conn: conn.(*net.UnixConn), queue: newReqQueue()}
	entry.users.Store(2)
	p.nextToken++
	p.register(f.streamID, entry)
	p.workers.Add(2)
	go p.writeRequest(entry, head)
	go p.readResponse(f.streamID, entry, head.isHeadRequest())
}

func (p *pipe) register(streamID uint32, entry *activeStream) {
	p.activeMu.Lock()
	var replaced *activeStream
	if p.stopped.Load() {
		replaced = entry
	} else {
		replaced = p.active[streamID]
		p.active[streamID] = entry
	}
	p.activeMu.Unlock()
	if replaced != nil {
		replaced.abort()
	}
}

func (p *pipe) unregister(streamID uint32, token uint64) {
	p.activeMu.Lock()
	entry := p.active[streamID]
	if entry != nil && entry.token == token {
		delete(p.active, streamID)
	} else {
		entry = nil
	}
	p.activeMu.Unlock()
	if entry != nil {
		entry.abort()
	}
}

func (p *pipe) writeRequest(entry *activeStream, head *validatedRequestHead) {
	defer p.workers.Done()
	defer entry.release()
	writer := &requestWriter{conn: entry.conn, pendingHead: head}
	for {
		data, ended, ok := entry.queue.pop()
		if !ok || entry.cancelled.Load() {
			return
		}
		if ended {
			writer.finish()
			return
		}
		writer.writeData(data)
	}
}

func (p *pipe) readResponse(streamID uint32, entry *activeStream, isHeadRequest bool) {
	defer p.workers.Done()
	defer entry.release()
	cancelled := &entry.cancelled
	err := streamResponse(entry.conn, isHeadRequest, &responseSink{
		cancelled: cancelled,
		onHead: func(status int, headers [][2]string) bool {
			return !cancelled.Load() && p.writeFrame(frameResHead, streamID, encodeResHead(status, headers))
		},
		onData: func(chunk []byte) bool {
			return !cancelled.Load() && p.writeFrame(frameResData, streamID, chunk)
		},
		onEnd: func() {
			if !cancelled.Load() {
				p.writeFrame(frameResEnd, streamID, nil)
			}
		},
	})
	if err != nil && !cancelled.Load() && !p.stopped.Load() {
		p.writeFrame(frameRST, streamID, []byte(err.Error()))
	}
	p.unregister(streamID, entry.token)
}

type activeStream struct {
	token     uint64
	conn      *net.UnixConn
	cancelled atomic.Bool
	queue     *reqQueue
	users     atomic.Int32
}

func (s *activeStream) abort() {
	s.cancelled.Store(true)
	s.queue.close()
	s.conn.CloseRead()
	s.conn.CloseWrite()
}

func (s *activeStream) release() {
	if s.users.Add(-1) == 0 {
		s.conn.Close()
	}
}

type reqQueue struct {
	mu     sync.Mutex
	items  [][]byte
	ended  bool
	closed bool
	ready  chan struct{}
}

func newReqQueue() *reqQueue {
	return &reqQueue{ready: make(chan struct{}, 1)}
}

func (q *reqQueue) update(change func()) {
	q.mu.Lock()
	change()
	q.mu.Unlock()
	select {
	case q.ready <- struct{}{}:
	default:
	}
}

func (q *reqQueue) push(data []byte) {
	q.update(func() {
		if !q.ended && !q.closed {
			q.items = append(q.items, data)
		}
	})
}

func (q *reqQueue) end() {
	q.update(func() { q.ended = true })
}

func (q *reqQueue) close() {
	q.update(func() { q.closed = true })
}

func (q *reqQueue) pop() (data []byte, ended bool, ok bool) {
	for {
		q.mu.Lock()
		switch {
		case q.closed && !q.ended && len(q.items) == 0:
			q.mu.Unlock()
			return nil, false, false
		case len(q.items) > 0:
			data, q.items = q.items[0], q.items[1:]
			q.mu.Unlock()
			return data, false, true
		case q.ended:
			q.mu.Unlock()
			return nil, true, true
		}
		q.mu.Unlock()
		<-q.ready
	}
}
