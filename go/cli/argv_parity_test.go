package cli

import (
	"bufio"
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

const parityFixture = "testdata/argv_parity.jsonl"

const stopLine = "STOP / HTTP/1.1"

var taggedFailure = regexp.MustCompile(`^[A-Z][A-Za-z0-9]*: \S`)

func execsVibestd(argv []string) bool {
	return len(argv) == 2 && argv[0] == "server" && argv[1] == "--foreground"
}

var updateParity = flag.Bool("update", false, "rewrite the expected stdout and stderr of testdata/argv_parity.jsonl with what the binary prints")

type route struct {
	method  string
	pattern string
	body    string
}

var parityRoutes = []route{
	{"GET", "/api/server/ping", `PING`},
	{"GET", "/api/project/location", `LOCATE`},
	{"GET", "/api/session", `{"data":[{"sessionId":"ses_1","title":"Build","agent":"general","harness":"pi","task":"do it","state":"idle"}],"cursor":{},"machines":[{"name":"mini","state":"connected","id":null}]}`},
	{"GET", "/api/session/ses_pane/read", `{"text":"one","terminal":{"machine":null,"target":{"pane":"%42"}},"view":null}`},
	{"POST", "/api/session/ses_m/send", `{"sessionId":"ses_1","machine":"mini"}`},
	{"GET", "/api/session/*/read", `{"text":"line one\nline two","terminal":{"machine":null,"target":{"pane":"p1","runtime":"herdr"}},"view":"tab 2"}`},
	{"GET", "/api/session/*", `{"session":{"sessionId":"ses_1","title":"Build","agent":"general","harness":"pi","task":"do it","state":"idle"},"reply":{"executionId":1,"outcome":"succeeded","text":"done","failure":null,"endedAt":2}}`},
	{"POST", "/api/session/run", `{"sessionId":"ses_2","notes":[{"message":"note"}]}`},
	{"POST", "/api/session/*/send", `{"sessionId":"ses_1"}`},
	{"POST", "/api/session/*/interrupt", `{"sessionId":"ses_1","message":"done"}`},
	{"POST", "/api/session/*/stop", `{"sessionId":"ses_1","message":"done"}`},
	{"POST", "/api/session/*/handoff", `{"sessionId":"ses_1","harness":"pi","runtime":"herdr"}`},
	{"POST", "/api/session/*/archive", `null`},
	{"POST", "/api/session/link", `{"edges":[{"from":{"sessionId":"ses_1"},"to":{"sessionId":"ses_2","machine":"mini"}}]}`},
	{"POST", "/api/session/unlink", `{"edges":[{"from":{"sessionId":"ses_1"},"to":{"sessionId":"ses_2","machine":"mini"}}]}`},
	{"GET", "/api/issue", `{"data":[{"issueId":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}],"cursor":{}}`},
	{"GET", "/api/issue/*", `{"issueId":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[{"sessionId":"ses_1","title":"Build","state":"idle"}],"artifacts":[],"createdAt":1,"updatedAt":2}`},
	{"POST", "/api/issue", `{"issueId":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}`},
	{"PATCH", "/api/issue/*", `{"issueId":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}`},
	{"GET", "/api/attention", `{"data":[{"attentionId":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}],"cursor":{}}`},
	{"POST", "/api/attention/resolve", `{"data":[{"attentionId":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}],"cursor":{}}`},
	{"POST", "/api/attention", `{"attentionId":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"GET", "/api/automation", `{"data":[{"automationId":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}],"cursor":{}}`},
	{"GET", "/api/automation/*", `{"automationId":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"POST", "/api/automation/*/run-now", `{"executionId":"exe_1"}`},
	{"POST", "/api/automation/*/*", `{"automationId":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"POST", "/api/automation", `{"automationId":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"PATCH", "/api/automation/*", `{"automationId":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"DELETE", "/api/automation/*", `null`},
	{"GET", "/api/project", `{"projects":[{"id":"prj_1","name":"shop","directory":"/tmp/shop","repositories":[]}]}`},
	{"GET", "/api/harness", `{"harnesses":[{"name":"pi","binary":"/bin/pi","available":true,"model":null}]}`},
	{"GET", "/api/harness/*/models", `{"models":[{"provider":"p","id":"m"}]}`},
	{"GET", "/api/agent", `{"agents":[{"name":"general","description":"d"}]}`},
	{"GET", "/api/machine", `{"machines":[{"name":"mini","target":"mini.local","status":"connected","id":"m1"}]}`},
	{"GET", "/api/mcp", `{"data":[{"name":"fs","description":null,"status":{"state":"connected","error":null}}],"cursor":{}}`},
	{"GET", "/api/mcp/tool", `{"data":[{"server":"fs","name":"read","description":"r","inputSchema":null}],"cursor":{}}`},
	{"GET", "/api/mcp/server/fs/skill", `{"data":[{"name":"s","frontmatter":{"description":null},"resources":[{"uri":"u","mimeType":null}]}],"cursor":{}}`},
	{"GET", "/api/mcp/server/fs/event", `{"data":[{"name":"e","description":null}],"cursor":{}}`},
	{"GET", "/api/mcp/server/fs/tool/read", `{"server":"fs","name":"read","description":null}`},
	{"GET", "/api/secret", `{"secrets":[{"name":"TOKEN","description":"d"}]}`},
	{"GET", "*", `{}`},
	{"*", "*", `{"ok":true}`},
}

func routeMatches(pattern, path string) bool {
	if pattern == "*" {
		return true
	}
	want := strings.Split(pattern, "/")
	got := strings.Split(path, "/")
	if len(want) != len(got) {
		return false
	}
	for i := range want {
		if want[i] != "*" && want[i] != got[i] {
			return false
		}
	}
	return true
}

func pingBody(version string) string {
	data, _ := json.Marshal(map[string]any{
		"protocol": json.Number(sock.Protocol),
		"version":  version,
		"pid":      4242,
		"instance": "inst_1",
		"capabilities": map[string]bool{
			"http": true, "requests": true, "watch": true, "remoteWatch": true, "events": true, "projects": true,
			"projectClone": true, "load": true, "agents": true, "worktrees": true, "stop": true, "mcp": true,
			"codemode": true, "automation": true, "harnessSetup": true,
		},
		"command": []string{"/bin/vibestd"},
	})
	return string(data)
}

func answer(method, target, version string, reply *string) string {
	path, _, _ := strings.Cut(target, "?")
	body := "{}"
	for _, r := range parityRoutes {
		if (r.method == "*" || r.method == method) && routeMatches(r.pattern, path) {
			body = r.body
			break
		}
	}
	if body == "PING" {
		return pingBody(version)
	}
	if body == "LOCATE" {
		return `{"projectId":"prj_1","directory":"/repo","archivedAt":null,"repositories":[]}`
	}
	if reply != nil {
		return *reply
	}
	return body
}

type parityCase struct {
	Line   string          `json:"-"`
	Test   string          `json:"test"`
	Argv   []string        `json:"argv"`
	Agent  bool            `json:"agent"`
	Reply  *string         `json:"reply"`
	Ping   *parityPing     `json:"ping"`
	Code   *int            `json:"code"`
	Stdout json.RawMessage `json:"stdout"`
	Stderr json.RawMessage `json:"stderr"`
	Reqs   json.RawMessage `json:"requests"`
}

type parityPing struct {
	Status   string `json:"status"`
	Body     string `json:"body"`
	Failures int    `json:"failures"`
}

type fakeVibestd struct {
	listener net.Listener
	mu       sync.Mutex
	seen     [][3]string
	done     sync.WaitGroup
}

func serveParity(t *testing.T, socket, version string, c *parityCase) *fakeVibestd {
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	server := &fakeVibestd{listener: listener}
	pingStatus, pingBody, failures := "200 OK", "", 0
	if c.Ping != nil {
		if c.Ping.Status != "" {
			pingStatus = c.Ping.Status
		}
		pingBody, failures = c.Ping.Body, c.Ping.Failures
	}
	server.done.Add(1)
	go func() {
		defer server.done.Done()
		for {
			conn, err := listener.Accept()
			if err != nil || !server.respond(conn, version, c.Reply, &failures, pingStatus, pingBody) {
				return
			}
		}
	}()
	return server
}

func (s *fakeVibestd) respond(conn net.Conn, version string, reply *string, failures *int, pingStatus, pingBody string) bool {
	defer conn.Close()
	request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
	if request.Line == stopLine {
		return false
	}
	s.mu.Lock()
	s.seen = append(s.seen, [3]string{request.Method, request.Route, request.Body})
	s.mu.Unlock()
	if request.Route == "/api/server/ping" && *failures > 0 {
		*failures--
		_ = testkit.WriteJSONResponse(conn, pingStatus, pingBody)
		return true
	}
	_ = testkit.WriteJSONResponse(conn, "200 OK", answer(request.Method, request.Route, version, reply))
	return true
}

func (s *fakeVibestd) stop(t *testing.T) [][3]string {
	defer s.listener.Close()
	conn, err := net.Dial("unix", s.listener.Addr().String())
	if err != nil {
		t.Error(err)
		return nil
	}
	_, _ = io.WriteString(conn, stopLine+"\r\n\r\n")
	_ = conn.Close()
	s.done.Wait()
	return s.seen
}

func encodeURIComponent(text string) string {
	var out strings.Builder
	for _, b := range []byte(text) {
		if b < 128 && ('a' <= b && b <= 'z' || 'A' <= b && b <= 'Z' || '0' <= b && b <= '9' || strings.IndexByte("-_.!~*'()", b) >= 0) {
			out.WriteByte(b)
		} else {
			fmt.Fprintf(&out, "%%%02X", b)
		}
	}
	return out.String()
}

type normalizer struct {
	root    string
	bin     string
	version string
}

func (n normalizer) apply(text string) string {
	out := strings.ReplaceAll(text, n.version, "$VERSION")
	if real, err := filepath.EvalSymlinks(n.bin); err == nil {
		out = strings.ReplaceAll(out, real, "$BIN")
	}
	out = strings.ReplaceAll(out, n.bin, "$BIN")
	real, _ := filepath.EvalSymlinks(n.root)
	for _, dir := range []string{real, n.root} {
		out = strings.ReplaceAll(out, encodeURIComponent(dir), "$EROOT")
		out = strings.ReplaceAll(out, dir, "$ROOT")
	}
	return out
}

func compactJSON(value any) string {
	var buf bytes.Buffer
	encoder := json.NewEncoder(&buf)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode(value)
	return strings.TrimSuffix(buf.String(), "\n")
}

func normalizeBody(body string) string {
	var object map[string]any
	if json.Unmarshal([]byte(body), &object) != nil || object == nil {
		return body
	}
	id, _ := object["requestId"].(string)
	uuid := len(id) == 36
	if uuid {
		object["requestId"] = "<uuid>"
	}
	hostEnv := false
	if env, ok := object["callerEnv"].(map[string]any); ok {
		_, hostEnv = env["__CF_USER_TEXT_ENCODING"]
		delete(env, "__CF_USER_TEXT_ENCODING")
	}
	if uuid || hostEnv {
		return compactJSON(object)
	}
	return body
}

type parityResult struct {
	code     int
	stdout   string
	stderr   string
	requests []any
}

func runParity(t *testing.T, version string, c *parityCase) parityResult {
	root := testkit.TempDir(t)
	home := filepath.Join(root, "home")
	repo := filepath.Join(root, "repo")
	for _, dir := range []string{home, repo} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Error(err)
		}
	}
	server := serveParity(t, filepath.Join(home, "vibest.sock"), version, c)
	env := []string{"PATH=/usr/bin:/bin", "HOME=" + root, "VIBEST_HOME=" + home, "TERM=dumb", "NO_COLOR=1"}
	if c.Agent {
		env = append(env, "VIBEST_SESSION_ID=ses_caller")
	}
	failing := filepath.Join(testkit.TempDir(t), "vibestd")
	testkit.WriteExecutable(t, failing, "#!/bin/sh\nexit 1\n")
	bin := installedWith(t, failing)
	got := invocation{bin: bin, args: c.Argv, env: env, dir: repo}.run(t)
	seen := server.stop(t)
	n := normalizer{root: root, bin: bin, version: version}
	result := parityResult{code: got.Code, stdout: n.apply(got.Stdout), stderr: n.apply(got.Stderr), requests: []any{}}
	for _, request := range seen {
		result.requests = append(result.requests, []any{n.apply(request[0]), n.apply(request[1]), normalizeBody(n.apply(request[2]))})
	}
	return result
}

func commandPath(line string) string {
	var words []string
	for _, word := range strings.Fields(line) {
		if strings.ContainsAny(word[:1], "[<-") {
			break
		}
		words = append(words, word)
	}
	return strings.Join(words, " ")
}

func showsUsage(streams []string, path string) bool {
	for _, stream := range streams {
		lines := strings.Split(stream, "\n")
		for i, line := range lines {
			if line != "Usage:" {
				continue
			}
			for _, usage := range lines[i+1:] {
				if !strings.HasPrefix(usage, "  ") {
					break
				}
				if commandPath(strings.TrimSpace(usage)) == path {
					return true
				}
			}
		}
	}
	return false
}

func jsonValues(text string) ([]any, bool) {
	decoder := json.NewDecoder(strings.NewReader(text))
	decoder.UseNumber()
	var values []any
	for {
		var value any
		err := decoder.Decode(&value)
		if err == io.EOF {
			return values, len(values) > 0
		}
		if err != nil {
			return nil, false
		}
		values = append(values, value)
	}
}

func sameOutput(want, got string) bool {
	if want == got {
		return true
	}
	wantValues, ok := jsonValues(want)
	if !ok {
		return false
	}
	gotValues, ok := jsonValues(got)
	return ok && reflect.DeepEqual(wantValues, gotValues)
}

func streamMatches(want json.RawMessage, got string, streams []string) bool {
	var value any
	if err := json.Unmarshal(want, &value); err != nil {
		return false
	}
	switch want := value.(type) {
	case bool:
		return want == (got != "")
	case map[string]any:
		path, _ := want["usage"].(string)
		return showsUsage(streams, path)
	case string:
		return sameOutput(want, got)
	}
	return false
}

func decodeJSON(raw []byte) any {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	_ = decoder.Decode(&value)
	return value
}

func requestSet(c *parityCase, requests any) any {
	list, ok := requests.([]any)
	if !ok || len(c.Argv) == 0 || c.Argv[0] != "doctor" {
		return requests
	}
	keyed := make([]string, len(list))
	for i, request := range list {
		encoded, _ := json.Marshal(request)
		keyed[i] = string(encoded)
	}
	sort.Strings(keyed)
	return keyed
}

func parityDifferences(c *parityCase, got parityResult) []string {
	var out []string
	if c.Code == nil || *c.Code != got.code {
		out = append(out, fmt.Sprintf("code: want %s got %d", codeText(c.Code), got.code))
	}
	actual, _ := json.Marshal(got.requests)
	if !reflect.DeepEqual(requestSet(c, decodeJSON(c.Reqs)), requestSet(c, decodeJSON(actual))) {
		out = append(out, fmt.Sprintf("requests: want %s got %s", c.Reqs, actual))
	}
	if first, _, _ := strings.Cut(got.stderr, "\n"); got.code == 1 && !execsVibestd(c.Argv) && !taggedFailure.MatchString(first) {
		out = append(out, fmt.Sprintf("stderr: a failure's first line is <Tag>: <message>, got %q", first))
	}
	streams := []string{got.stdout, got.stderr}
	textOnly := c.Code != nil && (*c.Code == 2 || *c.Code == 0 && asksHelp(c.Argv))
	for i, want := range []json.RawMessage{c.Stdout, c.Stderr} {
		if textOnly && want[0] == '"' {
			if (string(want) != "\"\"") != (streams[i] != "") {
				out = append(out, fmt.Sprintf("%s: want %s got %q", []string{"stdout", "stderr"}[i], want, streams[i]))
			}
			continue
		}
		if !streamMatches(want, streams[i], streams) {
			out = append(out, fmt.Sprintf("%s: want %s got %q", []string{"stdout", "stderr"}[i], want, streams[i]))
		}
	}
	return out
}

func asksHelp(argv []string) bool {
	for _, word := range argv {
		if word == "--" {
			return false
		}
		if word == "-h" || word == "--help" {
			return true
		}
	}
	return false
}

func readParityCases(t *testing.T) []*parityCase {
	data, err := os.ReadFile(parityFixture)
	if err != nil {
		t.Fatal(err)
	}
	var cases []*parityCase
	for _, line := range strings.Split(string(data), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		c := parityCase{Line: line}
		if err := json.Unmarshal([]byte(line), &c); err != nil {
			t.Fatalf("%v: %s", err, line)
		}
		cases = append(cases, &c)
	}
	return cases
}

func binaryVersion(t *testing.T) string {
	got := invocation{bin: vibestBin, args: []string{"--version"}}.run(t)
	return strings.TrimPrefix(strings.TrimSpace(got.Stdout), "vibest v")
}

func TestUsageCheckNeedsTheWholeCommandPath(t *testing.T) {
	leaf := []string{"", "Error: x\nUsage:\n  vibest ls [flags]\n"}
	root := []string{"Usage:\n  vibest [flags]\n  vibest [command]\n", ""}
	checks := []struct {
		streams []string
		path    string
		want    bool
	}{
		{leaf, "vibest ls", true},
		{leaf, "vibest", false},
		{leaf, "vibest l", false},
		{root, "vibest", true},
		{root, "vibest ls", false},
	}
	for _, check := range checks {
		if showsUsage(check.streams, check.path) != check.want {
			t.Errorf("showsUsage(%q, %q) != %v", check.streams, check.path, check.want)
		}
	}
}

func TestRemovedUnitTestArgvKeepTheirBehaviour(t *testing.T) {
	version := binaryVersion(t)
	cases := readParityCases(t)
	var mu sync.Mutex
	var failures []string
	var wg sync.WaitGroup
	limit := make(chan struct{}, 8)
	ran := 0
	for _, c := range cases {
		ran++
		wg.Add(1)
		limit <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-limit }()
			got := runParity(t, version, c)
			if *updateParity {
				c.Line = updatedStreams(c, got)
				return
			}
			differences := parityDifferences(c, got)
			if len(differences) > 0 {
				mu.Lock()
				failures = append(failures, fmt.Sprintf("%s (%q):\n  %s", c.Test, c.Argv, strings.Join(differences, "\n  ")))
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if *updateParity {
		lines := make([]string, len(cases))
		for i, c := range cases {
			lines[i] = c.Line
		}
		if err := os.WriteFile(parityFixture, []byte(strings.Join(lines, "\n")+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	t.Logf("argv parity: %d cases", ran)
	if len(failures) > 0 {
		t.Errorf("%d of %d failed:\n%s", len(failures), ran, strings.Join(failures, "\n"))
	}
}

func updatedStreams(c *parityCase, got parityResult) string {
	line := c.Line
	for i, want := range []json.RawMessage{c.Stdout, c.Stderr} {
		if len(want) == 0 || want[0] != '"' || sameOutput(decodeString(want), []string{got.stdout, got.stderr}[i]) {
			continue
		}
		key := []string{"\"stdout\":", "\"stderr\":"}[i]
		line = strings.Replace(line, key+string(want), key+compactJSON([]string{got.stdout, got.stderr}[i]), 1)
	}
	return line
}

func decodeString(raw json.RawMessage) string {
	var text string
	_ = json.Unmarshal(raw, &text)
	return text
}

func codeText(code *int) string {
	if code == nil {
		return "null"
	}
	return fmt.Sprint(*code)
}
