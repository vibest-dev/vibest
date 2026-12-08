package connect

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync/atomic"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

const (
	maxHeaderLineBytes  = 65536
	maxHeaderBlockBytes = 1048576
	responseChunkBytes  = 16384
	responseReaderBytes = 8192
)

func isValidPath(path string) bool {
	if path == "" || !strings.HasPrefix(path, "/") && path != "*" {
		return false
	}
	for i := 0; i < len(path); i++ {
		if path[i] <= 0x20 || path[i] == 0x7f {
			return false
		}
	}
	return true
}

func parseRustUint(text string, base int) (uint64, error) {
	if strings.HasPrefix(text, "+") && len(text) > 1 && text[1] != '+' && text[1] != '-' {
		text = text[1:]
	}
	return strconv.ParseUint(text, base, 64)
}

func parseContentLength(value string) (uint64, bool) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return 0, false
	}
	for i := 0; i < len(trimmed); i++ {
		if !isDigit(trimmed[i]) {
			return 0, false
		}
	}
	parsed, err := strconv.ParseUint(trimmed, 10, 64)
	return parsed, err == nil
}

func methodExpectsContentLength(method string) bool {
	return strings.EqualFold(method, "POST") || strings.EqualFold(method, "PUT") || strings.EqualFold(method, "PATCH")
}

func asciiLower(text string) string {
	out := []byte(text)
	for i, b := range out {
		if b >= 'A' && b <= 'Z' {
			out[i] = b + 'a' - 'A'
		}
	}
	return string(out)
}

type validatedRequestHead struct {
	method        string
	path          string
	headers       [][2]string
	hasHost       bool
	contentLength *uint64
}

func validateRequestHead(head reqHead) (*validatedRequestHead, bool) {
	if !sock.IsValidHeaderName(head.method) || !isValidPath(head.path) {
		return nil, false
	}
	valid := &validatedRequestHead{method: head.method, path: head.path}
	for _, header := range head.headers {
		name, value := header[0], header[1]
		if !sock.IsValidHeaderName(name) || !sock.IsValidHeaderValue(value) {
			return nil, false
		}
		switch {
		case strings.EqualFold(name, "transfer-encoding"):
			return nil, false
		case strings.EqualFold(name, "connection"):
			continue
		case strings.EqualFold(name, "content-length"):
			parsed, ok := parseContentLength(value)
			if !ok || valid.contentLength != nil && *valid.contentLength != parsed {
				return nil, false
			}
			valid.contentLength = &parsed
			continue
		case strings.EqualFold(name, "host"):
			if valid.hasHost {
				return nil, false
			}
			valid.hasHost = true
		}
		valid.headers = append(valid.headers, header)
	}
	return valid, true
}

func (h *validatedRequestHead) isHeadRequest() bool {
	return strings.EqualFold(h.method, "HEAD")
}

type bodyFraming int

const (
	framingNone bodyFraming = iota
	framingContentLength
	framingChunked
)

func encodeRequestHead(head *validatedRequestHead, framing bodyFraming, length uint64) []byte {
	var out strings.Builder
	fmt.Fprintf(&out, "%s %s HTTP/1.1\r\n", head.method, head.path)
	if !head.hasHost {
		out.WriteString("host: localhost\r\n")
	}
	for _, header := range head.headers {
		fmt.Fprintf(&out, "%s: %s\r\n", header[0], header[1])
	}
	switch framing {
	case framingContentLength:
		fmt.Fprintf(&out, "content-length: %d\r\n", length)
	case framingChunked:
		out.WriteString("transfer-encoding: chunked\r\n")
	}
	out.WriteString("connection: close\r\n\r\n")
	return []byte(out.String())
}

type requestWriter struct {
	conn        io.Writer
	pendingHead *validatedRequestHead
	chunked     bool
	failed      bool
}

func (w *requestWriter) write(data []byte) {
	if w.failed {
		return
	}
	if _, err := w.conn.Write(data); err != nil {
		w.failed = true
	}
}

func (w *requestWriter) writeData(data []byte) {
	if w.failed || len(data) == 0 {
		return
	}
	if head := w.pendingHead; head != nil {
		w.pendingHead = nil
		if head.contentLength != nil {
			w.write(encodeRequestHead(head, framingContentLength, *head.contentLength))
		} else {
			w.chunked = true
			w.write(encodeRequestHead(head, framingChunked, 0))
		}
	}
	if w.chunked {
		w.write([]byte(strconv.FormatInt(int64(len(data)), 16) + "\r\n"))
		w.write(data)
		w.write([]byte("\r\n"))
	} else {
		w.write(data)
	}
}

func (w *requestWriter) finish() {
	if w.failed {
		return
	}
	head := w.pendingHead
	switch {
	case head != nil && head.contentLength != nil:
		w.write(encodeRequestHead(head, framingContentLength, *head.contentLength))
	case head != nil && methodExpectsContentLength(head.method):
		w.write(encodeRequestHead(head, framingContentLength, 0))
	case head != nil:
		w.write(encodeRequestHead(head, framingNone, 0))
	case w.chunked:
		w.write([]byte("0\r\n\r\n"))
	}
}

type responseHead struct {
	status        int
	headers       [][2]string
	chunked       bool
	contentLength *uint64
}

type httpError string

func (e httpError) Error() string { return string(e) }

func ioErrorText(err error) error {
	return httpError(sock.OSErrorText(err))
}

func readLineBounded(reader *bufio.Reader) (string, bool, error) {
	var line []byte
	for {
		chunk, err := reader.ReadSlice('\n')
		if len(line)+len(chunk) > maxHeaderLineBytes {
			return "", false, httpError("HTTP header line too long")
		}
		line = append(line, chunk...)
		switch {
		case err == nil:
			line = trimLineEnd(line)
			if !utf8.Valid(line) {
				return "", false, httpError("non-UTF8 HTTP header line")
			}
			return string(line), true, nil
		case errors.Is(err, bufio.ErrBufferFull):
			continue
		case errors.Is(err, io.EOF) && len(line) == 0:
			return "", false, nil
		case errors.Is(err, io.EOF):
			return "", false, httpError("unexpected EOF reading HTTP line")
		default:
			return "", false, ioErrorText(err)
		}
	}
}

func trimLineEnd(line []byte) []byte {
	line = line[:len(line)-1]
	if n := len(line); n > 0 && line[n-1] == '\r' {
		line = line[:n-1]
	}
	return line
}

func readRequiredLine(reader *bufio.Reader, missing string) (string, error) {
	line, ok, err := readLineBounded(reader)
	if err != nil {
		return "", err
	}
	if !ok {
		return "", httpError(missing)
	}
	return line, nil
}

func asciiFields(text string) []string {
	return strings.FieldsFunc(text, func(r rune) bool {
		return r == ' ' || r == '\t' || r == '\n' || r == '\f' || r == '\r'
	})
}

func readResponseHead(reader *bufio.Reader) (*responseHead, error) {
	for {
		head, err := readOneResponseHead(reader)
		if err != nil {
			return nil, err
		}
		if head.status >= 100 && head.status < 200 && head.status != 101 {
			continue
		}
		return head, nil
	}
}

func readOneResponseHead(reader *bufio.Reader) (*responseHead, error) {
	statusLine, err := readRequiredLine(reader, "socket hang up")
	if err != nil {
		return nil, err
	}
	totalBytes := len(statusLine)
	parts := asciiFields(statusLine)
	if len(parts) == 0 {
		return nil, httpError("empty HTTP status line")
	}
	if !strings.HasPrefix(parts[0], "HTTP/") {
		return nil, httpError("invalid HTTP version: " + parts[0])
	}
	if len(parts) < 2 {
		return nil, httpError("missing HTTP status code")
	}
	status, err := parseRustUint(parts[1], 10)
	if err != nil || status > 0xffff {
		return nil, httpError("invalid HTTP status code: " + parts[1])
	}
	head := &responseHead{status: int(status), headers: [][2]string{}}
	for {
		line, err := readRequiredLine(reader, "incomplete HTTP response headers")
		if err != nil {
			return nil, err
		}
		totalBytes += len(line) + 2
		if totalBytes > maxHeaderBlockBytes {
			return nil, httpError("HTTP response headers too large")
		}
		if line == "" {
			return head, nil
		}
		if err := head.addHeader(line); err != nil {
			return nil, err
		}
	}
}

func (head *responseHead) addHeader(line string) error {
	rawName, rawValue, found := strings.Cut(line, ":")
	if !found {
		return httpError("malformed HTTP response header")
	}
	name := asciiLower(strings.TrimSpace(rawName))
	if name == "" {
		return httpError("empty HTTP response header name")
	}
	value := strings.TrimSpace(rawValue)
	switch name {
	case "transfer-encoding":
		tokens := strings.Split(value, ",")
		for i := len(tokens) - 1; i >= 0; i-- {
			if token := strings.TrimSpace(tokens[i]); token != "" {
				head.chunked = strings.EqualFold(token, "chunked")
				break
			}
		}
	case "content-length":
		parsed, ok := parseContentLength(value)
		if !ok {
			return httpError("invalid content-length: " + value)
		}
		if head.contentLength != nil && *head.contentLength != parsed {
			return httpError("conflicting content-length headers")
		}
		head.contentLength = &parsed
	}
	head.headers = append(head.headers, [2]string{name, value})
	return nil
}

type responseSink struct {
	cancelled *atomic.Bool
	onHead    func(status int, headers [][2]string) bool
	onData    func(chunk []byte) bool
	onEnd     func()
}

func streamChunkedBody(reader *bufio.Reader, sink *responseSink) (bool, error) {
	for {
		if sink.cancelled.Load() {
			return false, nil
		}
		sizeLine, err := readRequiredLine(reader, "unexpected EOF reading chunk size")
		if err != nil {
			return false, err
		}
		hex := strings.TrimSpace(strings.SplitN(sizeLine, ";", 2)[0])
		size, err := parseRustUint(hex, 16)
		if err != nil {
			return false, httpError("invalid chunk size: " + hex)
		}
		if size == 0 {
			return true, skipTrailers(reader)
		}
		if completed, err := streamFixedBody(reader, size, sink); !completed || err != nil {
			return false, err
		}
		crlf := make([]byte, 2)
		if _, err := io.ReadFull(reader, crlf); err != nil {
			return false, ioErrorText(err)
		}
		if string(crlf) != "\r\n" {
			return false, httpError("malformed chunk terminator")
		}
	}
}

func skipTrailers(reader *bufio.Reader) error {
	for {
		trailer, err := readRequiredLine(reader, "unexpected EOF reading chunk trailers")
		if err != nil || trailer == "" {
			return err
		}
	}
}

func streamFixedBody(reader *bufio.Reader, remaining uint64, sink *responseSink) (bool, error) {
	buf := make([]byte, responseChunkBytes)
	for remaining > 0 {
		if sink.cancelled.Load() {
			return false, nil
		}
		count, err := reader.Read(buf[:min(remaining, uint64(len(buf)))])
		if count == 0 && err == nil {
			continue
		}
		if count == 0 && errors.Is(err, io.EOF) {
			return false, httpError("unexpected EOF reading response body")
		}
		if count == 0 && err != nil {
			return false, ioErrorText(err)
		}
		if !sink.onData(buf[:count]) {
			return false, nil
		}
		remaining -= uint64(count)
	}
	return true, nil
}

func streamEOFBody(reader *bufio.Reader, sink *responseSink) (bool, error) {
	buf := make([]byte, responseChunkBytes)
	for {
		if sink.cancelled.Load() {
			return false, nil
		}
		count, err := reader.Read(buf)
		if count == 0 && err == nil {
			continue
		}
		if count == 0 && errors.Is(err, io.EOF) {
			return true, nil
		}
		if count == 0 && err != nil {
			return false, ioErrorText(err)
		}
		if !sink.onData(buf[:count]) {
			return false, nil
		}
	}
}

func streamResponse(conn net.Conn, isHeadRequest bool, sink *responseSink) error {
	reader := bufio.NewReaderSize(conn, responseReaderBytes)
	head, err := readResponseHead(reader)
	if err != nil {
		return err
	}
	if sink.cancelled.Load() || !sink.onHead(head.status, head.headers) {
		return nil
	}
	var completed bool
	switch {
	case isHeadRequest || head.status == 204 || head.status == 304 || head.status >= 100 && head.status < 200:
		completed = true
	case head.chunked:
		completed, err = streamChunkedBody(reader, sink)
	case head.contentLength != nil:
		completed, err = streamFixedBody(reader, *head.contentLength, sink)
	default:
		completed, err = streamEOFBody(reader, sink)
	}
	if err != nil {
		return err
	}
	if completed && !sink.cancelled.Load() {
		sink.onEnd()
	}
	return nil
}
