package sock

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type Response struct {
	Status  int
	Headers Headers
	Body    []byte
}

func (r *Response) IsSuccess() bool {
	return r.Status >= 200 && r.Status < 300
}

func (r *Response) Header(name string) (string, bool) {
	return r.Headers.Get(name)
}

type ErrorKind int

const (
	Unreachable ErrorKind = iota
	Timeout
	IO
	InvalidResponse
)

type RequestError struct {
	Kind    ErrorKind
	Code    string
	Message string
}

func (e *RequestError) Error() string {
	switch e.Kind {
	case Timeout:
		return "timeout: request timed out"
	case InvalidResponse:
		return e.Message
	default:
		return e.Code + ": " + e.Message
	}
}

func (e *RequestError) IsUnreachable() bool {
	return e.Kind == Unreachable
}

func invalidResponse(message string) *RequestError {
	return &RequestError{Kind: InvalidResponse, Message: message}
}

func einval(message string) *RequestError {
	return &RequestError{Kind: IO, Code: "EINVAL", Message: message}
}

func ClassifyIO(err error) *RequestError {
	message := OSErrorText(err)
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() || errors.Is(err, os.ErrDeadlineExceeded) {
		return &RequestError{Kind: Timeout}
	}
	errno, ok := ErrnoOf(err)
	if !ok {
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			return &RequestError{Kind: IO, Code: "ECONNRESET", Message: message}
		}
		return &RequestError{Kind: IO, Code: "EIO", Message: message}
	}
	switch errno {
	case syscall.ENOENT:
		return &RequestError{Kind: Unreachable, Code: "ENOENT", Message: message}
	case syscall.ECONNREFUSED:
		return &RequestError{Kind: Unreachable, Code: "ECONNREFUSED", Message: message}
	case syscall.ETIMEDOUT, syscall.EAGAIN:
		return &RequestError{Kind: Timeout}
	case syscall.ECONNRESET:
		return &RequestError{Kind: IO, Code: "ECONNRESET", Message: message}
	case syscall.ECONNABORTED:
		return &RequestError{Kind: IO, Code: "ECONNABORTED", Message: message}
	case syscall.EPIPE:
		return &RequestError{Kind: IO, Code: "EPIPE", Message: message}
	case syscall.EACCES, syscall.EPERM:
		return &RequestError{Kind: IO, Code: "EACCES", Message: message}
	case syscall.EINVAL:
		return &RequestError{Kind: IO, Code: "EINVAL", Message: message}
	}
	return &RequestError{Kind: IO, Code: "EIO", Message: message}
}

func IsValidRoute(route string) bool {
	if !strings.HasPrefix(route, "/") {
		return false
	}
	for i := 0; i < len(route); i++ {
		if route[i] <= 0x20 || route[i] == 0x7f {
			return false
		}
	}
	return true
}

func isTchar(b byte) bool {
	return isASCIIAlnum(b) || strings.IndexByte("!#$%&'*+-.^_`|~", b) >= 0
}

func IsValidHeaderName(name string) bool {
	if name == "" {
		return false
	}
	for i := 0; i < len(name); i++ {
		if !isTchar(name[i]) {
			return false
		}
	}
	return true
}

func IsValidHeaderValue(value string) bool {
	return strings.IndexAny(value, "\r\n\x00") < 0
}

func isManagedFramingHeader(name string) bool {
	return strings.EqualFold(name, "connection") ||
		strings.EqualFold(name, "content-length") ||
		strings.EqualFold(name, "transfer-encoding")
}

func EncodeRequest(method, route string, headers Headers, body []byte) ([]byte, error) {
	if !IsValidRoute(route) {
		return nil, einval("invalid route: " + route)
	}
	for _, header := range headers {
		if !IsValidHeaderName(header.Name) {
			return nil, einval("invalid header name: " + header.Name)
		}
		if !IsValidHeaderValue(header.Value) {
			return nil, einval("invalid header value for " + header.Name)
		}
	}
	var req bytes.Buffer
	fmt.Fprintf(&req, "%s %s HTTP/1.1\r\n", method, route)
	if _, ok := headers.Get("host"); !ok {
		req.WriteString("host: localhost\r\n")
	}
	for _, header := range headers {
		if !isManagedFramingHeader(header.Name) {
			fmt.Fprintf(&req, "%s: %s\r\n", header.Name, header.Value)
		}
	}
	if len(body) > 0 || method == "POST" || method == "PUT" || method == "PATCH" {
		fmt.Fprintf(&req, "content-length: %d\r\n", len(body))
	}
	req.WriteString("connection: close\r\n\r\n")
	req.Write(body)
	return req.Bytes(), nil
}

func decodeChunked(rest []byte) ([]byte, error) {
	var body []byte
	for {
		crlf := bytes.Index(rest, []byte("\r\n"))
		if crlf < 0 {
			return nil, invalidResponse("unexpected EOF reading chunk size")
		}
		line := string(rest[:crlf])
		hex := strings.TrimSpace(strings.SplitN(line, ";", 2)[0])
		size, err := strconv.ParseUint(hex, 16, 64)
		if err != nil {
			return nil, invalidResponse("invalid chunk size: " + hex)
		}
		rest = rest[crlf+2:]
		if size == 0 {
			if bytes.HasPrefix(rest, []byte("\r\n")) || bytes.Contains(rest, []byte("\r\n\r\n")) {
				return body, nil
			}
			return nil, invalidResponse("truncated chunked terminator")
		}
		if size > uint64(^uint(0)>>1)-2 {
			return nil, invalidResponse("chunk size overflow")
		}
		needed := int(size) + 2
		if len(rest) < needed || string(rest[size:needed]) != "\r\n" {
			return nil, invalidResponse("truncated or malformed chunk payload")
		}
		body = append(body, rest[:size]...)
		rest = rest[needed:]
	}
}

func ParseResponse(buf []byte) (*Response, error) {
	for {
		headEnd := bytes.Index(buf, []byte("\r\n\r\n"))
		if headEnd < 0 {
			return nil, invalidResponse("incomplete HTTP response headers")
		}
		head := string(buf[:headEnd])
		rest := buf[headEnd+4:]
		lines := strings.Split(head, "\r\n")
		status := strings.Fields(lines[0])
		if len(status) == 0 {
			return nil, invalidResponse("empty status line")
		}
		if !strings.HasPrefix(status[0], "HTTP/") {
			return nil, invalidResponse("invalid HTTP version: " + status[0])
		}
		if len(status) < 2 {
			return nil, invalidResponse("missing HTTP status code")
		}
		code, err := strconv.ParseUint(status[1], 10, 16)
		if err != nil {
			return nil, invalidResponse("invalid HTTP status code: " + status[1])
		}
		var headers Headers
		contentLength := -1
		chunked := false
		for _, line := range lines[1:] {
			name, value, found := strings.Cut(line, ":")
			if !found {
				continue
			}
			lower := strings.ToLower(strings.TrimSpace(name))
			trimmed := strings.TrimSpace(value)
			switch {
			case lower == "content-length":
				parsed, err := strconv.ParseUint(trimmed, 10, 63)
				if err != nil {
					return nil, invalidResponse("invalid content-length: " + trimmed)
				}
				if contentLength >= 0 && contentLength != int(parsed) {
					return nil, invalidResponse("conflicting content-length headers")
				}
				contentLength = int(parsed)
			case lower == "transfer-encoding":
				for _, token := range strings.Split(trimmed, ",") {
					if strings.EqualFold(strings.TrimSpace(token), "chunked") {
						chunked = true
					}
				}
			}
			headers = append(headers, Header{lower, trimmed})
		}
		if code >= 100 && code < 200 && code != 101 {
			buf = rest
			continue
		}
		var body []byte
		switch {
		case code == 204 || code == 304:
			body = []byte{}
		case chunked:
			body, err = decodeChunked(rest)
			if err != nil {
				return nil, err
			}
		case contentLength >= 0:
			if len(rest) < contentLength {
				return nil, invalidResponse("unexpected EOF reading response body")
			}
			body = rest[:contentLength]
		default:
			body = rest
		}
		return &Response{Status: int(code), Headers: headers, Body: body}, nil
	}
}

func classifyDial(err error) *RequestError {
	if errno, ok := ErrnoOf(err); ok && errno == syscall.EAGAIN {
		return &RequestError{Kind: Unreachable, Code: "EAGAIN", Message: OSErrorText(err)}
	}
	return ClassifyIO(err)
}

func Request(socketPath, method, route string, headers Headers, body []byte, timeout time.Duration) (*Response, error) {
	request, err := EncodeRequest(method, route, headers, body)
	if err != nil {
		return nil, err
	}
	deadline := time.Now().Add(timeout)
	conn, err := net.DialTimeout("unix", socketPath, timeout)
	if err != nil {
		return nil, classifyDial(err)
	}
	defer conn.Close()
	if err := conn.SetDeadline(deadline); err != nil {
		return nil, ClassifyIO(err)
	}
	if _, err := conn.Write(request); err != nil {
		return nil, ClassifyIO(err)
	}
	raw, err := io.ReadAll(conn)
	if err != nil {
		return nil, ClassifyIO(err)
	}
	if len(raw) == 0 {
		return nil, &RequestError{Kind: IO, Code: "ECONNRESET", Message: "socket hang up"}
	}
	return ParseResponse(raw)
}

func Get(socketPath, route string, headers Headers, timeout time.Duration) (*Response, error) {
	return Request(socketPath, "GET", route, headers, nil, timeout)
}

func Post(socketPath, route string, headers Headers, body []byte, timeout time.Duration) (*Response, error) {
	return Request(socketPath, "POST", route, headers, body, timeout)
}
