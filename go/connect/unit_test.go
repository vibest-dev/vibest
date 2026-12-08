package connect

import (
	"bufio"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

func TestConstantsMatchTypescriptPipeFrame(t *testing.T) {
	ts, err := os.ReadFile("../../packages/client/src/pipe-frame.ts")
	if err != nil {
		t.Fatal(err)
	}
	expected := []string{"encode(\"" + string(pipeMagic) + "\")", "HEADER_BYTES = " + strconv.Itoa(headerBytes)}
	for name, value := range map[string]byte{
		"FRAME_REQ_HEAD": frameReqHead, "FRAME_REQ_DATA": frameReqData, "FRAME_REQ_END": frameReqEnd,
		"FRAME_RES_HEAD": frameResHead, "FRAME_RES_DATA": frameResData, "FRAME_RES_END": frameResEnd,
		"FRAME_RST": frameRST, "FRAME_PING": framePing, "FRAME_PONG": framePong,
	} {
		expected = append(expected, name+" = "+strconv.Itoa(int(value)))
	}
	for _, want := range expected {
		if !strings.Contains(string(ts), want) {
			t.Errorf("pipe-frame.ts lacks %q", want)
		}
	}
}

func TestParsesMagicAndFramesOneByteAtATime(t *testing.T) {
	wire := append([]byte(nil), pipeMagic...)
	wire = append(wire, encodeFrame(framePing, 0, nil)...)
	wire = append(wire, encodeFrame(frameReqData, 42, []byte("hello"))...)
	var parser frameParser
	var frames []frame
	sawOK := false
	for index, b := range wire {
		status, got := parser.push([]byte{b})
		if index+1 < len(pipeMagic) {
			if status != magicPending || len(got) != 0 {
				t.Fatalf("byte %d: status %v frames %v", index, status, got)
			}
		} else {
			if status != magicOK {
				t.Fatalf("byte %d: status %v", index, status)
			}
			sawOK = true
		}
		frames = append(frames, got...)
	}
	want := []frame{{framePing, 0, nil}, {frameReqData, 42, []byte("hello")}}
	if !sawOK || !reflect.DeepEqual(frames, want) {
		t.Fatalf("frames %#v", frames)
	}
}

func TestDetectsMagicMismatchImmediately(t *testing.T) {
	var parser frameParser
	if status, _ := parser.push([]byte("VBHT")); status != magicPending {
		t.Fatal(status)
	}
	if status, _ := parser.push([]byte("X")); status != magicMismatch {
		t.Fatal(status)
	}
	var first frameParser
	if status, _ := first.push([]byte("{")); status != magicMismatch {
		t.Fatal(status)
	}
}

func TestDecodesValidReqHeadWithEscapesAndExtraFields(t *testing.T) {
	payload := `{
            "extra": [1, true, null, {"nested": "ok"}],
            "headers": [
                ["content-type", "application/json"],
                ["x-note", "line1\n\"quoted\"\\path\u0020\uD83D\uDE80"]
            ],
            "path": "/api/session?a=1&b=2",
            "method": "POST"
        }`
	head, ok := decodeReqHead([]byte(payload))
	want := reqHead{method: "POST", path: "/api/session?a=1&b=2", headers: [][2]string{
		{"content-type", "application/json"},
		{"x-note", "line1\n\"quoted\"\\path \U0001F680"},
	}}
	if !ok || !reflect.DeepEqual(head, want) {
		t.Fatalf("%v %#v", ok, head)
	}
}

func TestRejectsMalformedReqHeadPayloads(t *testing.T) {
	for _, payload := range []string{
		"",
		"not json",
		"{}",
		`{"method":"GET","path":"/a"}`,
		`{"method":"GET","path":"/a","headers":[["only-one"]]}`,
		`{"method":"GET","path":"/a","headers":[["a","b","c"]]}`,
		`{"method":"GET","path":"/a","headers":[]} trailing`,
		`{"method":"GET","path":"/a","headers":[["x","\uD800"]]}`,
		"\xff\xfe",
	} {
		if head, ok := decodeReqHead([]byte(payload)); ok {
			t.Errorf("%q decoded to %#v", payload, head)
		}
	}
}

func TestEncodesResHeadWithEscapedStrings(t *testing.T) {
	got := string(encodeResHead(200, [][2]string{
		{"content-type", "text/plain"},
		{"x-escaped", "a\"b\\c\nd\re\tf\x01"},
	}))
	want := `{"status":200,"headers":[["content-type","text/plain"],["x-escaped","a\"b\\c\nd\re\tf\u0001"]]}`
	if got != want {
		t.Fatalf("got %s", got)
	}
}

func TestValidatesRequestHeadersAndRejectsSmuggling(t *testing.T) {
	cases := []reqHead{
		{"POST", "/a", [][2]string{{"bad name", "v"}}},
		{"POST", "/a", [][2]string{{"x-ok", "v\r\ninjected: 1"}}},
		{"POST", "/a", [][2]string{{"x-ok", "v\x00nul"}}},
		{"POST", "/a", [][2]string{{"content-length", "5"}, {"transfer-encoding", "chunked"}}},
		{"POST", "/a", [][2]string{{"content-length", "not-a-number"}}},
		{"POST", "/a", [][2]string{{"content-length", "5"}, {"content-length", "6"}}},
		{"GET", "/a", [][2]string{{"host", "a"}, {"Host", "b"}}},
	}
	for _, head := range cases {
		if _, ok := validateRequestHead(head); ok {
			t.Errorf("accepted %#v", head)
		}
	}
}

func TestChecksFinalTransferEncodingAndRejectsEmptyResponseHeaderName(t *testing.T) {
	read := func(raw string) (*responseHead, error) {
		return readResponseHead(bufio.NewReader(strings.NewReader(raw)))
	}
	if head, err := read("HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip, chunked\r\n\r\n"); err != nil || !head.chunked {
		t.Fatal(head, err)
	}
	if head, err := read("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked, gzip\r\n\r\n"); err != nil || head.chunked {
		t.Fatal(head, err)
	}
	if _, err := read("HTTP/1.1 200 OK\r\n: val\r\n\r\n"); err == nil {
		t.Fatal("empty header name accepted")
	}
}
