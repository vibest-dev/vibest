package cli

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

const parityFixture = "testdata/argv_parity.jsonl"

var unportedHandlers = map[string]bool{
	"":                    true,
	"agent ls":            true,
	"archive":             true,
	"attention ls":        true,
	"attention open":      true,
	"attention reply":     true,
	"attention resolve":   true,
	"auth list":           true,
	"automation create":   true,
	"automation get":      true,
	"automation ls":       true,
	"automation pause":    true,
	"automation remove":   true,
	"automation resume":   true,
	"automation run-now":  true,
	"automation update":   true,
	"connect":             true,
	"daemon --foreground": true,
	"doctor":              true,
	"handoff":             true,
	"harness ls":          true,
	"harness models":      true,
	"harness setup":       true,
	"interrupt":           true,
	"issue create":        true,
	"issue get":           true,
	"issue ls":            true,
	"issue update":        true,
	"ls":                  true,
	"machine add":         true,
	"machine ls":          true,
	"machine remove":      true,
	"mcp add":             true,
	"mcp call":            true,
	"mcp exec":            true,
	"mcp ls":              true,
	"mcp read":            true,
	"mcp remove":          true,
	"mcp search":          true,
	"onboard":             true,
	"peek":                true,
	"project add":         true,
	"project archive":     true,
	"project clone":       true,
	"project create":      true,
	"project ls":          true,
	"project move":        true,
	"result":              true,
	"run":                 true,
	"secret get":          true,
	"secret list":         true,
	"secret read":         true,
	"secret rm":           true,
	"secret set":          true,
	"secret write":        true,
	"send":                true,
	"server status":       true,
	"server stop":         true,
	"session link":        true,
	"session unlink":      true,
	"skill get":           true,
	"skill ls":            true,
	"status":              true,
	"stop":                true,
}

func routedHandler(argv []string) (string, bool) {
	switch {
	case len(argv) == 2 && argv[0] == "daemon" && argv[1] == "--foreground":
		return "daemon --foreground", true
	case len(argv) == 1 && argv[0] == "connect":
		return "connect", true
	}
	root := rootCommand()
	result := shape(root, argv)
	help, version, invalid := builtinOutcome(result)
	if help || version || invalid != "" || len(result.errors) > 0 {
		return "", false
	}
	matches, err := parseCommand(root, result.argv, nil)
	if err != nil {
		return "", false
	}
	return strings.Join(matches.leaf().Path, " "), true
}

func unported(argv []string) bool {
	path, ok := routedHandler(argv)
	return ok && unportedHandlers[path]
}

type route struct {
	method  string
	pattern string
	body    string
}

var parityRoutes = []route{
	{"GET", "/api/daemon/ping", `PING`},
	{"GET", "/api/session", `{"sessions":[{"id":"ses_1","name":"Build","agent":"general","status":"idle","task":"do it","reply":"done","harness":"pi","machine":null}],"machines":[{"name":"mini","state":"connected","id":null}]}`},
	{"GET", "/api/session/ses_pane/peek", `{"text":"one","terminal":{"machine":null,"target":{"pane":"%42"}},"view":null}`},
	{"POST", "/api/session/ses_m/send", `{"id":"ses_1","machine":"mini"}`},
	{"GET", "/api/session/*/peek", `{"text":"line one\nline two","terminal":{"machine":null,"target":{"pane":"p1","runtime":"herdr"}},"view":"tab 2"}`},
	{"GET", "/api/session/*", `{"id":"ses_1","name":"Build","agent":"general","status":"idle","task":"do it","reply":"done","harness":"pi","machine":null}`},
	{"POST", "/api/session/run", `{"id":"ses_2","harness":"pi","runtime":"herdr","machine":null,"notes":[{"message":"note"}]}`},
	{"POST", "/api/session/*/send", `{"id":"ses_1"}`},
	{"POST", "/api/session/*/interrupt", `{"id":"ses_1","message":"done"}`},
	{"POST", "/api/session/*/stop", `{"id":"ses_1","message":"done"}`},
	{"POST", "/api/session/*/handoff", `{"id":"ses_1","harness":"pi","runtime":"herdr"}`},
	{"POST", "/api/session/*/archive", `null`},
	{"POST", "/api/session/link", `{"edges":[{"from":{"id":"ses_1","machine":null},"to":{"id":"ses_2","machine":"mini"}}]}`},
	{"POST", "/api/session/unlink", `{"edges":[{"from":{"id":"ses_1","machine":null},"to":{"id":"ses_2","machine":"mini"}}]}`},
	{"GET", "/api/issue", `[{"id":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}]`},
	{"GET", "/api/issue/*", `{"id":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[{"id":"ses_1","name":"Build"}],"artifacts":[],"createdAt":1,"updatedAt":2}`},
	{"POST", "/api/issue", `{"id":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}`},
	{"PATCH", "/api/issue/*", `{"id":"iss_1","number":1,"ref":"I-1","title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}`},
	{"GET", "/api/attention", `[{"id":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}]`},
	{"POST", "/api/attention/resolve", `[{"id":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}]`},
	{"POST", "/api/attention/*/reply", `{"id":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"POST", "/api/attention", `{"id":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"GET", "/api/automation", `[{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}]`},
	{"GET", "/api/automation/*", `{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"POST", "/api/automation/*/run-now", `{"executionId":"exe_1"}`},
	{"POST", "/api/automation/*/*", `{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"POST", "/api/automation", `{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"PATCH", "/api/automation/*", `{"id":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}`},
	{"DELETE", "/api/automation/*", `null`},
	{"GET", "/api/project", `{"projects":[{"id":"prj_1","name":"shop","directory":"/tmp/shop","repositories":[]}]}`},
	{"GET", "/api/harness", `{"harnesses":[{"name":"pi","binary":"/bin/pi","available":true,"model":null}]}`},
	{"GET", "/api/harness/*/models", `{"models":[{"provider":"p","id":"m"}]}`},
	{"GET", "/api/agent", `{"agents":[{"name":"general","description":"d"}]}`},
	{"GET", "/api/machine", `{"machines":[{"name":"mini","target":"mini.local","state":"connected","id":"m1"}]}`},
	{"GET", "/api/mcp", `[{"name":"fs","description":null,"status":{"state":"connected","error":null}}]`},
	{"GET", "/api/mcp/tools", `[{"server":"fs","name":"read","description":"r","inputSchema":null}]`},
	{"GET", "/api/mcp/fs/skills", `[{"name":"s","frontmatter":{"description":null},"resources":[{"uri":"u","mimeType":null}]}]`},
	{"GET", "/api/mcp/fs/events", `[{"name":"e","description":null}]`},
	{"GET", "/api/mcp/fs/tools/read", `{"server":"fs","name":"read","description":null}`},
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
	if reply != nil {
		return *reply
	}
	return body
}

type parityCase struct {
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
			if err != nil {
				return
			}
			server.respond(conn, version, c.Reply, &failures, pingStatus, pingBody)
		}
	}()
	return server
}

func (s *fakeVibestd) respond(conn net.Conn, version string, reply *string, failures *int, pingStatus, pingBody string) {
	defer conn.Close()
	request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
	s.mu.Lock()
	s.seen = append(s.seen, [3]string{request.Method, request.Route, request.Body})
	s.mu.Unlock()
	if request.Route == "/api/daemon/ping" && *failures > 0 {
		*failures--
		_ = testkit.WriteJSONResponse(conn, pingStatus, pingBody)
		return
	}
	_ = testkit.WriteJSONResponse(conn, "200 OK", answer(request.Method, request.Route, version, reply))
}

func (s *fakeVibestd) stop() [][3]string {
	_ = s.listener.Close()
	s.done.Wait()
	return s.seen
}

func encodeURIComponent(text string) string {
	var out strings.Builder
	for _, b := range []byte(text) {
		if b < 128 && (asciiAlnum(rune(b)) || strings.IndexByte("-_.!~*'()", b) >= 0) {
			out.WriteByte(b)
		} else {
			fmt.Fprintf(&out, "%%%02X", b)
		}
	}
	return out.String()
}

type normalizer struct {
	root    string
	version string
}

func (n normalizer) apply(text string) string {
	out := strings.ReplaceAll(text, n.version, "$VERSION")
	if real, err := filepath.EvalSymlinks(vibestBin); err == nil {
		out = strings.ReplaceAll(out, real, "$BIN")
	}
	out = strings.ReplaceAll(out, vibestBin, "$BIN")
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
	decoder := json.NewDecoder(strings.NewReader(body))
	decoder.UseNumber()
	var object map[string]any
	if decoder.Decode(&object) != nil || object == nil {
		return body
	}
	id, _ := object["request"].(string)
	uuid := len(id) == 36
	if uuid {
		object["request"] = "<uuid>"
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
	env := []string{"PATH=/usr/bin:/bin", "HOME=" + root, "VIBEST_HOME=" + home, "VIBEST_SERVER_EXEC=/usr/bin/false", "TERM=dumb", "NO_COLOR=1"}
	if c.Agent {
		env = append(env, "VIBEST_SESSION_ID=ses_caller")
	}
	got := invocation{bin: vibestBin, args: c.Argv, env: env, dir: repo}.run(t)
	seen := server.stop()
	n := normalizer{root: root, version: version}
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
		for _, line := range strings.Split(stream, "\n") {
			if rest, ok := strings.CutPrefix(line, "Usage: "); ok && commandPath(rest) == path {
				return true
			}
		}
	}
	return false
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
		return want == got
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

func parityDifferences(c *parityCase, got parityResult) []string {
	var out []string
	if c.Code == nil || *c.Code != got.code {
		out = append(out, fmt.Sprintf("code: want %s got %d", codeText(c.Code), got.code))
	}
	actual, _ := json.Marshal(got.requests)
	if !reflect.DeepEqual(decodeJSON(c.Reqs), decodeJSON(actual)) {
		out = append(out, fmt.Sprintf("requests: want %s got %s", c.Reqs, actual))
	}
	streams := []string{got.stdout, got.stderr}
	for i, want := range []json.RawMessage{c.Stdout, c.Stderr} {
		if !streamMatches(want, streams[i], streams) {
			out = append(out, fmt.Sprintf("%s: want %s got %q", []string{"stdout", "stderr"}[i], want, streams[i]))
		}
	}
	return out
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
		var c parityCase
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
	leaf := []string{"", "error: x\n\nUsage: vibest ls [OPTIONS]\n"}
	root := []string{"Usage: vibest [OPTIONS]\n       vibest <COMMAND>\n", ""}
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
	ran, skipped := 0, 0
	for _, c := range cases {
		if unported(c.Argv) {
			skipped++
			continue
		}
		ran++
		wg.Add(1)
		limit <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-limit }()
			differences := parityDifferences(c, runParity(t, version, c))
			if len(differences) > 0 {
				mu.Lock()
				failures = append(failures, fmt.Sprintf("%s (%q):\n  %s", c.Test, c.Argv, strings.Join(differences, "\n  ")))
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	t.Logf("argv parity: %d cases, %d ran, %d skipped as unported", len(cases), ran, skipped)
	if len(failures) > 0 {
		t.Errorf("%d of %d failed:\n%s", len(failures), ran, strings.Join(failures, "\n"))
	}
}

func codeText(code *int) string {
	if code == nil {
		return "null"
	}
	return fmt.Sprint(*code)
}
