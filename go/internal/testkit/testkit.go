package testkit

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TempDir(t testing.TB) string {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "vbt-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return dir
}

func WriteExecutable(t testing.TB, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
		t.Fatal(err)
	}
}

func Symlink(t testing.TB, target, link string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(link), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
}

func ReadOnlyUntilTheEnd(t testing.TB, dirs ...string) {
	t.Helper()
	for _, dir := range dirs {
		if err := os.Chmod(dir, 0o555); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	}
}

type Request struct {
	Method  string
	Route   string
	Line    string
	Headers map[string]string
	Body    string
}

func ReadHTTPRequest(reader *bufio.Reader) (Request, error) {
	line, err := reader.ReadString('\n')
	if err != nil {
		return Request{}, err
	}
	line = strings.TrimRight(line, "\r\n")
	fields := strings.Fields(line)
	request := Request{Line: line, Headers: map[string]string{}}
	if len(fields) > 0 {
		request.Method = fields[0]
	}
	if len(fields) > 1 {
		request.Route = fields[1]
	}
	for {
		header, err := reader.ReadString('\n')
		if err != nil {
			return request, err
		}
		header = strings.TrimRight(header, "\r\n")
		if header == "" {
			break
		}
		if name, value, ok := strings.Cut(header, ":"); ok {
			request.Headers[strings.ToLower(strings.TrimSpace(name))] = strings.TrimSpace(value)
		}
	}
	length, _ := strconv.Atoi(request.Headers["content-length"])
	body := make([]byte, length)
	if _, err := io.ReadFull(reader, body); err != nil {
		return request, err
	}
	request.Body = string(body)
	return request, nil
}

func WriteHTTP(w io.Writer, statusLine, contentType, body string) error {
	_, err := fmt.Fprintf(w, "HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", statusLine, contentType, len(body), body)
	return err
}

func WriteJSONResponse(w io.Writer, statusLine, body string) error {
	return WriteHTTP(w, statusLine, "application/json", body)
}
