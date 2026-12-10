package sock

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestVibestHeadersSendTheDirectoryAsItIs(t *testing.T) {
	headers := VibestHeaders{SessionID: "ses_1", Directory: "/tmp/my repo/100%/中文/a-_.!~*'()"}.ToHeaders()
	if value, _ := headers.Get(HeaderProtocol); value != Protocol {
		t.Fatal(value)
	}
	if value, _ := headers.Get(HeaderDirectory); value != "/tmp/my repo/100%/中文/a-_.!~*'()" {
		t.Fatal(value)
	}
	if _, ok := headers.Get(HeaderHarness); ok {
		t.Fatal("absent harness sent")
	}
}

func TestStructuredValuesMatchTheSharedFixtures(t *testing.T) {
	raw, err := os.ReadFile("../../packages/protocol/fixtures/headers.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures struct {
		Session []struct{ SessionId, Process, Wire string }
		Harness []struct{ Harness, Session, Wire string }
	}
	if err := json.Unmarshal(raw, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, c := range fixtures.Session {
		if got := SessionValue(c.SessionId, c.Process); got != c.Wire {
			t.Errorf("SessionValue(%q, %q) = %q, want %q", c.SessionId, c.Process, got, c.Wire)
		}
	}
	for _, c := range fixtures.Harness {
		if got := ItemValue(c.Harness, c.Session); got != c.Wire {
			t.Errorf("ItemValue(%q, %q) = %q, want %q", c.Harness, c.Session, got, c.Wire)
		}
	}
}

func TestItemValueLeavesOutWhatCannotBeWritten(t *testing.T) {
	for _, c := range []struct{ token, session, want string }{
		{"claude", "a\nb", "claude"},
		{"claude", "中文", "claude"},
		{"claude", "a\x7fb", "claude"},
		{"not a token", "s", ""},
		{"", "s", ""},
	} {
		if got := ItemValue(c.token, c.session); got != c.want {
			t.Errorf("ItemValue(%q, %q) = %q, want %q", c.token, c.session, got, c.want)
		}
	}
}

func TestAppendServerLog(t *testing.T) {
	dir := t.TempDir()
	AppendServerLog(dir, "first line")
	AppendServerLog(dir, "second line\n")
	content, _ := os.ReadFile(filepath.Join(dir, "vibestd.log"))
	if string(content) != "first line\nsecond line\n" {
		t.Fatalf("%q", content)
	}
}

func TestFormatUTCISO(t *testing.T) {
	for _, c := range []struct {
		at   time.Time
		want string
	}{
		{time.Unix(0, 0), "1970-01-01T00:00:00.000Z"},
		{time.Unix(951_868_799, 999_000_000), "2000-02-29T23:59:59.999Z"},
		{time.Unix(1_796_139_045, 123_000_000), "2026-12-01T15:30:45.123Z"},
	} {
		if got := FormatUTCISO(c.at); got != c.want {
			t.Fatalf("%s != %s", got, c.want)
		}
	}
}

func TestJSONKeepsKeyOrderAndText(t *testing.T) {
	sep := string(rune(0x2028))
	value, err := ParseJSON([]byte("{\"b\":1,\"a\":[1.5,1e3,0.0001,1e-7,1e+16,-2,\"<&>" + sep + "\\" + "u0001é\"],\"e\":{},\"f\":[],\"b\":2}"))
	if err != nil {
		t.Fatal(err)
	}
	escaped := "\\" + "u2028"
	if got := JSON(value); got != "{\"b\":2,\"a\":[1.5,1e3,0.0001,1e-7,1e+16,-2,\"<&>"+escaped+"\\"+"u0001é\"],\"e\":{},\"f\":[]}" {
		t.Fatal(got)
	}
	if got := PrettyJSON(value); got != "{\n  \"b\": 2,\n  \"a\": [\n    1.5,\n    1e3,\n    0.0001,\n    1e-7,\n    1e+16,\n    -2,\n    \"<&>"+escaped+"\\"+"u0001é\"\n  ],\n  \"e\": {},\n  \"f\": []\n}" {
		t.Fatal(got)
	}
}

func TestParseResponse(t *testing.T) {
	response, err := ParseResponse([]byte("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhelloextra"))
	if err != nil || response.Status != 200 || string(response.Body) != "hello" {
		t.Fatal(response, err)
	}
	chunked, err := ParseResponse([]byte("HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip, chunked\r\n\r\n6;ext=1\r\nhello \r\n5\r\nworld\r\n0\r\n\r\n"))
	if err != nil || string(chunked.Body) != "hello world" {
		t.Fatal(chunked, err)
	}
	for raw, want := range map[string]string{
		"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nshort":                          "unexpected EOF reading response body",
		"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nContent-Length: 6\r\n\r\nhello!":     "conflicting content-length headers",
		"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n":       "truncated chunked terminator",
		"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nffffffffffffffff\r\nab": "chunk size overflow",
	} {
		if _, err := ParseResponse([]byte(raw)); err == nil || err.Error() != want {
			t.Fatalf("%q: %v", raw, err)
		}
	}
}

func TestEncodeRequest(t *testing.T) {
	encoded, err := EncodeRequest("PATCH", "/api/issue/29", Headers{
		{"Host", "vibest.local"}, {"Connection", "keep-alive"}, {"Content-Length", "999"},
		{"Transfer-Encoding", "chunked"}, {"X-Custom", "ok"},
	}, []byte("abc"))
	if err != nil || string(encoded) != "PATCH /api/issue/29 HTTP/1.1\r\nHost: vibest.local\r\nX-Custom: ok\r\ncontent-length: 3\r\nconnection: close\r\n\r\nabc" {
		t.Fatalf("%q %v", encoded, err)
	}
	for _, route := range []string{"", "api/ping", "/api/with space", "/api/with\x7fdel"} {
		if _, err := EncodeRequest("GET", route, nil, nil); err == nil {
			t.Fatal(route)
		}
	}
	for _, header := range []Header{{"bad name", "v"}, {"content-length\r\n", "9"}, {"x-test", "ok\r\nInjected: 1"}, {"x-test", "ok\x00"}} {
		if _, err := EncodeRequest("POST", "/api/test", Headers{header}, []byte("{}")); err == nil {
			t.Fatal(header)
		}
	}
}
