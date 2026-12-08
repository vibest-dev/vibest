package api

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/vibest-dev/vibest/go/sock"
)

const (
	DefaultTimeout        = 60 * time.Second
	DefaultConnectTimeout = 5 * time.Second
	PingTimeout           = 1 * time.Second
)

const unixBaseURL = "http://vibest"

type Client struct {
	socketPath string
	headers    CallerHeaders
	timeout    time.Duration
}

func Unix(socketPath string) *Client {
	return UnixWithHeaders(socketPath, ProtocolOnly())
}

func UnixWithHeaders(socketPath string, headers CallerHeaders) *Client {
	return &Client{socketPath: socketPath, headers: headers, timeout: DefaultTimeout}
}

func (c *Client) WithHeaders(headers CallerHeaders) *Client {
	cloned := *c
	cloned.headers = headers
	return &cloned
}

func (c *Client) WithTimeout(timeout time.Duration) *Client {
	cloned := *c
	cloned.timeout = timeout
	return &cloned
}

func (c *Client) WithoutTimeout() *Client {
	cloned := *c
	cloned.timeout = 0
	return &cloned
}

func (c *Client) Headers() CallerHeaders {
	return c.headers
}

func (c *Client) BuildURL(path string, query [][2]string) string {
	return unixBaseURL + buildTarget(path, query)
}

func (c *Client) BuildURLWithQuery(path string, query any) string {
	return c.BuildURL(path, QueryPairs(query))
}

func QueryPairs(query any) [][2]string {
	object, ok := sock.Normalize(query).(*sock.Object)
	if !ok {
		return nil
	}
	var pairs [][2]string
	for _, key := range object.Keys() {
		value, _ := object.Get(key)
		switch v := value.(type) {
		case nil:
		case string:
			pairs = append(pairs, [2]string{key, v})
		case bool:
			pairs = append(pairs, [2]string{key, strconv.FormatBool(v)})
		case json.Number:
			pairs = append(pairs, [2]string{key, sock.FormatNumber(string(v))})
		default:
			pairs = append(pairs, [2]string{key, sock.JSON(v)})
		}
	}
	return pairs
}

func (c *Client) Ping() (PingResult, error) {
	var ping PingResult
	err := c.do("GET", EndpointDaemonPing.Path, nil, nil, PingTimeout, &ping)
	return ping, err
}

func (c *Client) GetJSON(path string, out any) error {
	return c.do("GET", path, nil, nil, c.timeout, out)
}

func (c *Client) GetJSONQuery(path string, query, out any) error {
	return c.do("GET", path, QueryPairs(query), nil, c.timeout, out)
}

func (c *Client) PostJSON(path string, body, out any) error {
	return c.do("POST", path, nil, encodeBody(body), c.timeout, out)
}

func (c *Client) PostEmptyJSON(path string, out any) error {
	return c.do("POST", path, nil, nil, c.timeout, out)
}

func (c *Client) PostNoContent(path string, body any) error {
	return c.do("POST", path, nil, encodeBody(body), c.timeout, nil)
}

func (c *Client) PutJSON(path string, body, out any) error {
	return c.do("PUT", path, nil, encodeBody(body), c.timeout, out)
}

func (c *Client) PatchJSON(path string, body, out any) error {
	return c.do("PATCH", path, nil, encodeBody(body), c.timeout, out)
}

func (c *Client) DeleteJSON(path string, out any) error {
	return c.do("DELETE", path, nil, nil, c.timeout, out)
}

func (c *Client) DeleteNoContent(path string) error {
	return c.do("DELETE", path, nil, nil, c.timeout, nil)
}

func (c *Client) Call(method, path string, query [][2]string, body any) (any, bool, error) {
	var payload []byte
	if body != nil {
		payload = encodeBody(body)
	}
	exchange, err := c.send(method, buildTarget(path, query), payload, c.timeout, "")
	if err != nil {
		return nil, false, err
	}
	data, err := exchange.readBody()
	if err != nil {
		return nil, false, err
	}
	if len(data) == 0 {
		return nil, false, nil
	}
	value, err := sock.ParseJSON(data)
	if err != nil {
		return nil, false, decodeError("JSON response for "+path, data, err)
	}
	return value, true, nil
}

func (c *Client) GetSSE(path string) (*SseStream, error) {
	return c.openSSE("GET", buildTarget(path, nil), nil)
}

func (c *Client) PostSSE(path string, body any) (*SseStream, error) {
	return c.openSSE("POST", buildTarget(path, nil), encodeBody(body))
}

func (c *Client) openSSE(method, target string, body []byte) (*SseStream, error) {
	exchange, err := c.send(method, target, body, c.timeout, "text/event-stream")
	if err != nil {
		var apiErr *ApiError
		if c.timeout > 0 && errors.As(err, &apiErr) && apiErr.IsTimeout() {
			return nil, &ApiError{Kind: ErrTimeout, Detail: "timed out waiting for SSE response headers"}
		}
		return nil, err
	}
	_ = exchange.conn.SetDeadline(time.Time{})
	return newSseStream(exchange), nil
}

func encodeBody(body any) []byte {
	return []byte(sock.JSON(body))
}

func (c *Client) do(method, path string, query [][2]string, body []byte, timeout time.Duration, out any) error {
	exchange, err := c.send(method, buildTarget(path, query), body, timeout, "")
	if err != nil {
		return err
	}
	if out == nil {
		exchange.close()
		return nil
	}
	data, err := exchange.readBody()
	if err != nil {
		return err
	}
	if err := decodeInto(data, out); err != nil {
		return decodeError("JSON response for "+path, data, err)
	}
	return nil
}

func decodeInto(data []byte, out any) error {
	if target, ok := out.(*any); ok {
		value, err := sock.ParseJSON(data)
		if err != nil {
			return err
		}
		*target = value
		return nil
	}
	return json.Unmarshal(data, out)
}

type exchange struct {
	conn     net.Conn
	response *http.Response
	url      string
}

func (e *exchange) close() {
	_ = e.conn.Close()
}

func (e *exchange) readBody() ([]byte, error) {
	defer e.close()
	data, err := io.ReadAll(e.response.Body)
	if err != nil {
		return nil, transportError("error decoding response body for url ("+e.url+")", err)
	}
	return data, nil
}

func (c *Client) send(method, target string, body []byte, timeout time.Duration, accept string) (*exchange, error) {
	request, err := c.encodeRequest(method, target, body, accept)
	if err != nil {
		return nil, err
	}
	url := unixBaseURL + target
	sending := "error sending request for url (" + url + ")"
	connectTimeout := DefaultConnectTimeout
	var deadline time.Time
	if timeout > 0 {
		deadline = time.Now().Add(timeout)
		connectTimeout = min(connectTimeout, timeout)
	}
	conn, err := net.DialTimeout("unix", c.socketPath, connectTimeout)
	if err != nil {
		apiErr := transportError(sending, err)
		apiErr.Connect = true
		return nil, apiErr
	}
	if err := conn.SetDeadline(deadline); err != nil {
		conn.Close()
		return nil, transportError(sending, err)
	}
	if _, err := conn.Write(request); err != nil {
		conn.Close()
		return nil, transportError(sending, err)
	}
	response, err := readResponse(bufio.NewReader(conn))
	if err != nil {
		conn.Close()
		return nil, transportError(sending, err)
	}
	result := &exchange{conn: conn, response: response, url: url}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		data, err := result.readBody()
		if err != nil {
			return nil, err
		}
		return nil, ApiErrorFromResponse(response.StatusCode, data)
	}
	return result, nil
}

func readResponse(reader *bufio.Reader) (*http.Response, error) {
	for {
		response, err := http.ReadResponse(reader, nil)
		if err != nil {
			return nil, err
		}
		if response.StatusCode >= 200 || response.StatusCode == 101 || response.StatusCode < 100 {
			return response, nil
		}
	}
}

func transportError(detail string, err error) *ApiError {
	var netErr net.Error
	timedOut := errors.As(err, &netErr) && netErr.Timeout() || errors.Is(err, os.ErrDeadlineExceeded)
	return &ApiError{Kind: ErrHTTP, Detail: detail, Source: err, TimedOut: timedOut}
}

func (c *Client) encodeRequest(method, target string, body []byte, accept string) ([]byte, error) {
	headers, err := c.headers.HeaderList()
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	out.WriteString(method + " " + target + " HTTP/1.1\r\n")
	for _, header := range headers {
		out.WriteString(header.Name + ": " + header.Value + "\r\n")
	}
	if accept != "" {
		out.WriteString("accept: " + accept + "\r\n")
	}
	if body != nil {
		out.WriteString("content-type: application/json\r\n")
	}
	if accept == "" {
		out.WriteString("accept: */*\r\n")
	}
	out.WriteString("host: vibest\r\n")
	if body != nil {
		out.WriteString("content-length: " + strconv.Itoa(len(body)) + "\r\n")
	}
	out.WriteString("\r\n")
	out.Write(body)
	return out.Bytes(), nil
}

func buildTarget(path string, query [][2]string) string {
	path, _, _ = strings.Cut(strings.ReplaceAll(path, "\\", "/"), "#")
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	rawPath, rawQuery, hasQuery := strings.Cut(path, "?")
	target := percentEncode(rawPath, " \"#<>?`{}^")
	if hasQuery {
		target += "?" + percentEncode(rawQuery, " \"#<>'")
	}
	for i, pair := range query {
		switch {
		case i == 0 && !hasQuery:
			target += "?"
		case i > 0 || rawQuery != "":
			target += "&"
		}
		target += formEncode(pair[0]) + "=" + formEncode(pair[1])
	}
	return target
}

const upperHex = "0123456789ABCDEF"

func percentEncode(text, set string) string {
	var out strings.Builder
	for i := 0; i < len(text); i++ {
		b := text[i]
		if b < 0x20 || b >= 0x7f || strings.IndexByte(set, b) >= 0 {
			out.WriteByte('%')
			out.WriteByte(upperHex[b>>4])
			out.WriteByte(upperHex[b&0x0f])
		} else {
			out.WriteByte(b)
		}
	}
	return out.String()
}

func formEncode(text string) string {
	var out strings.Builder
	for i := 0; i < len(text); i++ {
		b := text[i]
		switch {
		case b == ' ':
			out.WriteByte('+')
		case b >= '0' && b <= '9' || b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z' || strings.IndexByte("*-._", b) >= 0:
			out.WriteByte(b)
		default:
			out.WriteByte('%')
			out.WriteByte(upperHex[b>>4])
			out.WriteByte(upperHex[b&0x0f])
		}
	}
	return out.String()
}

func decodeError(context string, data []byte, err error) *ApiError {
	return &ApiError{Kind: ErrDecode, Context: context, Source: serdeError(data, err)}
}

func serdeError(data []byte, err error) error {
	var syntax *json.SyntaxError
	if len(bytes.TrimSpace(data)) == 0 {
		return errors.New("EOF while parsing a value at " + position(data, len(data)))
	}
	if err.Error() == "trailing characters" {
		return errors.New("trailing characters at " + position(data, trailingOffset(data)))
	}
	if !errors.As(err, &syntax) {
		return err
	}
	switch {
	case strings.HasSuffix(syntax.Error(), "looking for beginning of value"):
		return errors.New("expected value at " + position(data, int(syntax.Offset)))
	case strings.HasSuffix(syntax.Error(), "after top-level value"):
		return errors.New("trailing characters at " + position(data, int(syntax.Offset)))
	}
	return err
}

func trailingOffset(data []byte) int {
	decoder := json.NewDecoder(bytes.NewReader(data))
	var first json.RawMessage
	_ = decoder.Decode(&first)
	offset := int(decoder.InputOffset())
	for offset < len(data) && strings.IndexByte(" \t\r\n", data[offset]) >= 0 {
		offset++
	}
	return offset + 1
}

func position(data []byte, offset int) string {
	offset = min(offset, len(data))
	line := 1 + bytes.Count(data[:offset], []byte("\n"))
	column := offset - (bytes.LastIndexByte(data[:offset], '\n') + 1)
	return "line " + strconv.Itoa(line) + " column " + strconv.Itoa(column)
}
