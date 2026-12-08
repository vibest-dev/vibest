package sock

import (
	"os"
	"path/filepath"
	"regexp"
	"testing"
	"time"
)

func TestProtocolMatchesTypeScriptSchema(t *testing.T) {
	source, err := os.ReadFile("../../packages/schema/src/version.ts")
	if err != nil {
		t.Fatal(err)
	}
	match := regexp.MustCompile("(?m)^export const PROTOCOL = (\\d+)").FindSubmatch(source)
	if match == nil || string(match[1]) != Protocol {
		t.Fatalf("PROTOCOL %q, version.ts %q", Protocol, match)
	}
}

func TestVibestHeadersEncodeCwd(t *testing.T) {
	headers := VibestHeaders{Caller: "session", SessionID: "ses_1", Cwd: "/tmp/my repo/100%/中文/a-_.!~*'()"}.ToHeaders()
	if value, _ := headers.Get("vibest-protocol"); value != Protocol {
		t.Fatal(value)
	}
	if value, _ := headers.Get("vibest-cwd"); value != "%2Ftmp%2Fmy%20repo%2F100%25%2F%E4%B8%AD%E6%96%87%2Fa-_.!~*'()" {
		t.Fatal(value)
	}
	if _, ok := headers.Get("vibest-harness"); ok {
		t.Fatal("absent harness sent")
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

func TestJSONMatchesSerde(t *testing.T) {
	sep := string(rune(0x2028))
	value, err := ParseJSON([]byte("{\"b\":1,\"a\":[1.5,1e3,0.0001,1e-7,1e+16,-2,\"<&>" + sep + "\\" + "u0001é\"],\"e\":{},\"f\":[],\"b\":2}"))
	if err != nil {
		t.Fatal(err)
	}
	if got := JSON(value); got != "{\"b\":2,\"a\":[1.5,1000.0,0.0001,1e-7,1e+16,-2,\"<&>"+sep+"\\"+"u0001é\"],\"e\":{},\"f\":[]}" {
		t.Fatal(got)
	}
	if got := PrettyJSON(value); got != "{\n  \"b\": 2,\n  \"a\": [\n    1.5,\n    1000.0,\n    0.0001,\n    1e-7,\n    1e+16,\n    -2,\n    \"<&>"+sep+"\\"+"u0001é\"\n  ],\n  \"e\": {},\n  \"f\": []\n}" {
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

func TestFormatFloatMatchesSerdeJSON(t *testing.T) {
	for _, c := range [][2]string{
		{"0.0", "0.0"},
		{"-0.0", "-0.0"},
		{"1.0", "1.0"},
		{"1.5", "1.5"},
		{"0.1", "0.1"},
		{"0.0001", "0.0001"},
		{"0.00001", "0.00001"},
		{"1e-7", "1e-7"},
		{"123456789012345.0", "123456789012345.0"},
		{"1e15", "1000000000000000.0"},
		{"1e16", "1e+16"},
		{"1.5e17", "1.5e+17"},
		{"1e21", "1e+21"},
		{"1e22", "1e+22"},
		{"1.5e300", "1.5e+300"},
		{"5e-324", "5e-324"},
		{"1.7976931348623157e308", "1.7976931348623157e+308"},
		{"22.0", "22.0"},
		{"100.0", "100.0"},
		{"0.3", "0.3"},
		{"2.5e-5", "0.000025"},
		{"-1e16", "-1e+16"},
		{"123.456", "123.456"},
	} {
		if got := FormatNumber(c[0]); got != c[1] {
			t.Fatalf("%s: %s != %s", c[0], got, c[1])
		}
	}
}
