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
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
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
	endpoint api.Endpoint
	path     string
	body     string
}

func answers[T any](r api.Route[T], body T) route {
	return answersAt(r, r.Path, body)
}

func answersAt[T any](r api.Route[T], path string, body T) route {
	if !pathMatches(r.Path, path) {
		panic(path + " is not a path of " + r.ID)
	}
	data, err := json.Marshal(body)
	if err != nil {
		panic(r.ID + ": " + err.Error())
	}
	return route{endpoint: r.Endpoint, path: path, body: string(data)}
}

const (
	localEnvironmentID = "00000000-0000-4000-8000-000000000001"
	peerEnvironmentID  = "00000000-0000-4000-8000-000000000002"
	firstSessionID     = "ses_0123456789abABCDEFGHIJKLMN"
	secondSessionID    = "ses_0123456789abABCDEFGHIJKLMO"
	firstRef           = `{"environmentId":"` + localEnvironmentID + `","sessionId":"` + firstSessionID + `"}`
	secondRef          = `{"environmentId":"` + peerEnvironmentID + `","sessionId":"` + secondSessionID + `"}`
)

func session(id string) api.SessionInfo {
	return api.SessionInfo{EnvironmentID: localEnvironmentID, SessionId: id, ProjectId: "prj_1", Title: "Build", Agent: "general", Harness: "pi", Runtime: "herdr", Directory: "/repo", Task: new("do it"), State: api.SessionStateOpen, To: []api.SessionRef{}}
}

func issue() api.IssueInfo {
	return api.IssueInfo{IssueId: "iss_1", ProjectId: "prj_1", Number: 1, Title: "Ship", Status: api.IssueStatusTodo, Sessions: []api.SessionRef{}, Artifacts: []string{}, CreatedAt: 1, UpdatedAt: 2}
}

func attention() api.AttentionInfo {
	return api.AttentionInfo{AttentionId: "att_1", ProjectId: "prj_1", SessionId: new("ses_1"), Summary: "Decide", CreatedAt: 1, UpdatedAt: 2}
}

func automation() api.AutomationInfo {
	return api.AutomationInfo{
		AutomationId: "aut_1", Name: "nightly", ProjectId: "prj_1", TimeZone: "UTC", Status: api.AutomationStatusActive, CreatedAt: 1, UpdatedAt: 2,
		Actor:   api.AutomationActor{Session: &api.AutomationActorSession{EnvironmentID: localEnvironmentID, SessionId: "ses_1"}},
		Trigger: api.AutomationTrigger{Every: &api.AutomationTriggerEveryVariant{Every: "1h"}},
		Action:  api.AutomationStoredAction{Prompt: &api.AutomationStoredActionPrompt{Prompt: "p"}},
	}
}

func edges() api.SessionEdges {
	return api.SessionEdges{Edges: []api.SessionEdge{{From: api.SessionRef{EnvironmentID: localEnvironmentID, SessionId: firstSessionID}, To: api.SessionRef{EnvironmentID: peerEnvironmentID, SessionId: secondSessionID}}}}
}

var parityRoutes = []route{
	answers(api.RouteServerStop, api.ServerStopped{Instance: "inst"}),
	answers(api.RouteProjectLocate, api.ProjectInfo{ProjectId: "prj_1", Directory: "/repo", Repositories: []api.ProjectRepository{}}),
	answers(api.RouteSessionList, api.SessionPage{Data: []api.SessionInfo{session("ses_1")}, Environments: []api.EnvironmentInfo{{Name: "mini", EnvironmentID: peerEnvironmentID, Status: api.EnvironmentInfoStatusConnected, Target: api.EnvironmentTarget{Ssh: &api.EnvironmentTargetSsh{Destination: "mini.local"}}}}}),
	answersAt(api.RouteSessionRead, "/api/session/ses_pane/read", api.SessionScreen{Text: "one", Terminal: &api.SessionScreenTerminal{Runtime: "herdr", Target: map[string]string{"pane": "%42"}}}),
	answers(api.RouteSessionRead, api.SessionScreen{Text: "line one\nline two", Terminal: &api.SessionScreenTerminal{Runtime: "herdr", Target: map[string]string{"pane": "p1"}}, View: new("tab 2")}),
	answers(api.RouteSessionGet, api.SessionResult{Session: session("ses_1"), Reply: &api.SessionReply{ExecutionId: 1, Outcome: api.SessionReplyOutcomeCompleted, Text: new("done"), EndedAt: new(api.Float(2))}}),
	answers(api.RouteSessionRun, api.SessionAck{SessionId: "ses_2", Notes: []api.SessionAckNotesItem{{Message: "note"}}}),
	answersAt(api.RouteSessionSend, "/api/session/ses_m/send", api.SessionAck{SessionId: "ses_1", EnvironmentID: new(peerEnvironmentID)}),
	answers(api.RouteSessionSend, api.SessionAck{SessionId: "ses_1"}),
	answers(api.RouteSessionInterrupt, api.SessionAck{SessionId: "ses_1", Message: new("done")}),
	answers(api.RouteSessionStop, api.SessionAck{SessionId: "ses_1", Message: new("done")}),
	answers(api.RouteSessionHandoff, api.SessionAck{SessionId: "ses_1"}),
	answers(api.RouteSessionArchive, api.SessionArchiveResponse{SessionId: "ses_1", Processes: api.SessionArchiveResponseProcessesExited, Pane: api.SessionArchiveResponsePaneClosed, Workspace: api.SessionArchiveResponseWorkspaceNone, Worktree: api.SessionArchiveResponseWorktreeRemoved, Path: "/repo/.wt/ses_1", Branches: []api.SessionArchiveResponseBranchesItem{}}),
	answers(api.RouteSessionLink, edges()),
	answers(api.RouteSessionUnlink, edges()),
	answers(api.RouteExperimentalSessionTurns, api.TurnPage{Data: []api.TurnInfo{{ExecutionId: 2, Outcome: new(api.TurnInfoOutcomeCompleted), Summary: "Done", AllocatedAt: 1, EndedAt: new(api.Float(2)), Changes: &api.TurnChanges{FileCount: 1, Additions: 3, Deletions: 1}}}}),
	answers(api.RouteExperimentalSessionTurnDiff, api.TurnDiffPage{Data: []api.VcsFileDiff{{File: "a.ts", Patch: "p", Additions: 3, Deletions: 1, Status: api.VcsFileDiffStatusModified}}}),
	answers(api.RouteExperimentalSessionTurnRestore, api.TurnRestore{SessionId: "ses_1", ExecutionId: new(api.Float(2)), Directory: "/repo", Files: []api.TurnRestoreFile{{File: "a.ts", Status: api.TurnRestoreFileStatusModified, Outside: true}}, Left: []string{}, Undo: new("vibest turn restore ses_1")}),
	answers(api.RouteIssueList, api.IssuePage{Data: []api.IssueInfo{issue()}}),
	answers(api.RouteIssueGet, api.IssueResult{Issue: issue(), Sessions: []api.SessionInfo{session("ses_1")}}),
	answers(api.RouteIssueCreate, issue()),
	answers(api.RouteIssueUpdate, issue()),
	answers(api.RouteAttentionList, api.AttentionPage{Data: []api.AttentionInfo{attention()}}),
	answers(api.RouteAttentionResolve, api.AttentionResolvePage{Data: []api.AttentionInfo{attention()}}),
	answers(api.RouteAttentionOpen, attention()),
	answers(api.RouteAutomationList, api.AutomationPage{Data: []api.AutomationInfo{automation()}}),
	answers(api.RouteAutomationGet, automation()),
	answers(api.RouteAutomationRunNow, automation()),
	answers(api.RouteAutomationPause, automation()),
	answers(api.RouteAutomationResume, automation()),
	answers(api.RouteAutomationCreate, automation()),
	answers(api.RouteAutomationUpdate, automation()),
	answers(api.RouteProjectList, api.ProjectPage{Data: []api.ProjectInfo{{ProjectId: "prj_1", Directory: "/tmp/shop", Repositories: []api.ProjectRepository{}}}}),
	answers(api.RouteHarnessList, api.HarnessPage{Data: []api.HarnessInfo{{HarnessId: "pi", Binary: "/bin/pi", Status: api.HarnessStatus{Available: &api.HarnessStatusAvailable{}}, Listing: api.HarnessListing{Listed: &api.HarnessListingListed{ListedAt: 1}}}}}),
	answersAt(api.RouteHarnessGet, "/api/harness/current", api.HarnessInfo{HarnessId: "current", Binary: "current", Version: new("1.0.0"), Status: api.HarnessStatus{Available: &api.HarnessStatusAvailable{}}, Listing: api.HarnessListing{Listed: &api.HarnessListingListed{ListedAt: 1}}, Upgrade: &api.HarnessUpgradePlan{Run: &api.HarnessUpgradePlanRun{Method: api.HarnessUpgradeMethodNpm, Path: "/usr/lib/node_modules/current/cli.js", Argv: []string{"/usr/bin/true"}, Env: []api.HarnessUpgradePlanRunEnvItem{}, Directory: "/"}}}),
	answers(api.RouteHarnessModels, api.HarnessModelPage{Data: []api.HarnessModel{{ModelId: "m", Name: "M", Default: true, Provider: new("p")}}}),
	answers(api.RouteAgentList, api.AgentPage{Data: []api.AgentPageDataItem{{AgentId: "general", Description: "d", Plugin: "vibest"}}, Invalid: []api.AgentPageInvalidItem{}}),
	answers(api.RouteEnvironmentList, api.EnvironmentPage{EnvironmentID: localEnvironmentID, Data: []api.EnvironmentInfo{{Name: "mini", EnvironmentID: peerEnvironmentID, Status: api.EnvironmentInfoStatusConnected, Target: api.EnvironmentTarget{Ssh: &api.EnvironmentTargetSsh{Destination: "mini.local"}}, Runtimes: []api.RuntimeStatus{{Runtime: "hc", Status: api.RuntimeStatusStatusOnline}}}}, Guests: []api.EnvironmentGuest{}}),
	answers(api.RouteMcpList, api.McpServerPage{Data: []api.McpServerInfo{{Name: "fs", Type: api.McpServerInfoTypeLocal, Exposure: api.McpExposureModeSkill, Status: api.McpStatus{Connected: &api.McpStatusConnectedVariant{}}, ToolCount: 1}}, Problems: []string{}}),
	answers(api.RouteMcpTools, api.McpToolPage{Data: []api.McpToolInfo{{Server: "fs", Name: "read", Description: new("r"), Signature: "read(): unknown", InputSchema: map[string]json.RawMessage{}}}}),
	answersAt(api.RouteExperimentalMcpSkills, "/api/experimental/mcp/server/fs/skill", api.McpSkillPage{Data: []api.McpSkillEntry{{Uri: "skill://s", Frontmatter: api.McpSkillFrontmatter{Name: "s"}, Resources: []api.McpSkillResource{{Uri: "u"}}}}}),
	answersAt(api.RouteExperimentalMcpEvents, "/api/experimental/mcp/server/fs/event", api.McpEventPage{Data: []api.McpEventType{{Name: "e"}}}),
	answersAt(api.RouteMcpDescribe, "/api/mcp/server/fs/tool/read", api.McpToolInfo{Server: "fs", Name: "read", Signature: "read(): unknown", InputSchema: map[string]json.RawMessage{}}),
	answers(api.RouteSecretList, api.SecretPage{Data: []api.SecretInfo{{Name: "TOKEN", Description: new("d")}}}),
	answers(api.RouteSecretGet, api.SecretInfo{Name: "TOKEN", Description: new("d")}),
	answers(api.RouteSecretReadFile, api.SecretFileRead{Content: "A=<vibest-secret:TOKEN>"}),
	answers(api.RouteSecretWriteFile, api.SecretFileWritten{Restored: 1}),
	answers(api.RouteMcpAdd, api.McpServerInfo{Name: "fs", Type: api.McpServerInfoTypeLocal, Exposure: api.McpExposureModeSkill, Status: api.McpStatus{Connected: &api.McpStatusConnectedVariant{}}, ToolCount: 1}),
	answers(api.RouteMcpDescribe, api.McpToolInfo{Server: "fs", Name: "read", Signature: "read(): unknown", InputSchema: map[string]json.RawMessage{}}),
	answers(api.RouteMcpSearch, api.McpToolPage{Data: []api.McpToolInfo{{Server: "fs", Name: "read", Signature: "read(): unknown", InputSchema: map[string]json.RawMessage{}}}}),
	answers(api.RouteMcpCall, api.McpCallResult{Content: []api.McpCallContent{{Text: &api.McpCallContentTextVariant{Text: "ok"}}}}),
	answers(api.RouteExperimentalMcpRead, api.McpReadResourceResult{Uri: "u", Contents: []api.McpResourceContent{{Uri: "u", Text: new("ok")}}}),
	answers(api.RouteExperimentalCodemodeExecute, api.CodeModeExecutionResult{Succeeded: &api.CodeModeExecutionResultSucceeded{Value: json.RawMessage("1"), Logs: []string{}, Calls: []api.CodeModeToolCallRecord{}, StoreWrites: api.CodeModeStoreWrites{Set: map[string]json.RawMessage{}, Delete: []string{}}}}),
	answers(api.RouteExperimentalCodemodeDeclarations, api.CodeModeDeclarationsResult{Declarations: "declare const x: number;", Servers: []string{"fs"}, ToolCount: 1, Problems: []string{}}),
	answers(api.RouteExperimentalRuntimeDoctor, api.RuntimeDoctorPage{Data: []api.RuntimeCheck{{Runtime: "hc", Status: "online", Name: "herdr-core 0.1.22", Checks: []api.RuntimeCheckChecksItem{}}}}),
	answers(api.RouteExperimentalServerRequests, api.RequestCountPage{Data: []api.ServerRequestCount{}}),
	answers(api.RouteExperimentalServerConcurrency, api.ServerConcurrency{Problems: []string{}, Unsupported: []string{}}),
	answers(api.RoutePluginList, api.PluginPage{Data: []api.PluginPageDataItem{}, Problems: []string{}}),
	answers(api.RouteIntegrationList, api.IntegrationPage{Data: []api.IntegrationInfo{}}),
	answers(api.RouteExperimentalHarnessSetup, api.HarnessSetupPage{Data: []api.HarnessSetupPageDataItem{}}),
	answers(api.RouteProjectCreate, api.ProjectCreated{Directory: "/repo", Folders: []api.ProjectCreatedFoldersItem{}}),
	answers(api.RouteProjectAdd, api.ProjectInfo{ProjectId: "prj_1", Directory: "/repo", Repositories: []api.ProjectRepository{}}),
	answers(api.RouteProjectMove, api.ProjectMoved{ProjectId: "prj_1", From: "/old", To: "/repo", Repaired: []string{}, Manual: []string{}}),
	answers(api.RouteProjectArchive, api.ProjectArchived{ProjectId: "prj_1", ArchivedSessionIds: []string{}, KeptWorktrees: []api.ProjectArchivedKeptWorktreesItem{}, PausedAutomationIds: []string{}}),
	answers(api.RouteEnvironmentAdd, api.EnvironmentAdded{Environment: api.EnvironmentInfo{Name: "mini", EnvironmentID: peerEnvironmentID, Status: api.EnvironmentInfoStatusConnected, Target: api.EnvironmentTarget{Ssh: &api.EnvironmentTargetSsh{Destination: "mini.local"}}}, Notes: []api.EnvironmentAddedNotesItem{}}),
	answers(api.RouteEnvironmentInvite, api.EnvironmentInvited{Code: "vbi1_abc", Name: "mini", ExpiresAt: 2}),
	answers(api.RouteEnvironmentRevoke, api.EnvironmentRevoked{EnvironmentID: peerEnvironmentID, Name: "mini"}),
	answers(api.RouteEnvironmentRemove, api.EnvironmentRemoved{EnvironmentID: peerEnvironmentID, Name: "mini", Notes: []api.EnvironmentRemovedNotesItem{}}),
	answers(api.RouteHookReady, api.HookReady{}),
	answers(api.RouteSessionLaunch, api.EntryLaunched{SessionId: "ses_new", ProjectId: "prj_1", Runtime: "hc", Terminal: map[string]string{"address": "t1"}, Location: "hc t1"}),
	{endpoint: api.EndpointProjectClone, path: api.EndpointProjectClone.Path, body: `{"projectId":"prj_1","directory":"/repo"}`},
	answers(api.RouteSessionAttach, api.EntryAttached{ProjectId: "prj_1", Directory: "/repo", Place: api.EntryAttachedPlace{Launch: &api.EntryAttachedPlaceLaunch{Runtime: "hc"}}}),
}

func pathMatches(template, path string) bool {
	want := strings.Split(template, "/")
	got := strings.Split(path, "/")
	if len(want) != len(got) {
		return false
	}
	for i := range want {
		if !strings.HasPrefix(want[i], "{") && want[i] != got[i] {
			return false
		}
	}
	return true
}

func literalSegments(template string) int {
	count := 0
	for _, segment := range strings.Split(template, "/") {
		if !strings.HasPrefix(segment, "{") {
			count++
		}
	}
	return count
}

func endpointOf(method, path string) (api.Endpoint, bool) {
	var found api.Endpoint
	ok := false
	for _, endpoint := range api.AllEndpoints {
		if endpoint.Method == method && pathMatches(endpoint.Path, path) && (!ok || literalSegments(endpoint.Path) > literalSegments(found.Path)) {
			found, ok = endpoint, true
		}
	}
	return found, ok
}

func pingBody(version string) string {
	protocol, _ := strconv.ParseFloat(sock.Protocol, 64)
	data, err := json.Marshal(api.ServerInfo{
		Protocol: new(api.Float(protocol)),
		Version:  version,
		Pid:      new(api.Float(4242)),
		Instance: new("inst_1"),
		Runtimes: []api.ServerRuntime{{Kind: "hc", Status: "online"}},
		Capabilities: map[string]bool{
			"http": true, "requests": true, "watch": true, "remoteWatch": true, "events": true, "projects": true,
			"projectClone": true, "load": true, "agents": true, "worktrees": true, "stop": true, "mcp": true,
			"codemode": true, "automation": true, "harnessSetup": true,
		},
		Command: []string{"/bin/vibestd"},
	})
	if err != nil {
		panic(err)
	}
	return string(data)
}

type parityAnswer struct {
	status, body string
	problem      string
	sse          bool
}

func answer(method, target, version string, reply *string) parityAnswer {
	path, _, _ := strings.Cut(target, "?")
	endpoint, ok := endpointOf(method, path)
	switch {
	case !ok:
		return parityAnswer{status: "404 Not Found", body: `{"_tag":"NotFound","message":"no endpoint"}`, problem: "the CLI called " + method + " " + path + ", which no endpoint of the contract has"}
	case endpoint.ID == api.EndpointServerPing.ID:
		return parityAnswer{status: "200 OK", body: pingBody(version)}
	case endpoint.ID == api.EndpointProjectLocate.ID:
		reply = nil
	case !endpoint.JSON && !endpoint.SSE:
		return parityAnswer{status: "204 No Content"}
	}
	var mock *route
	for i := range parityRoutes {
		r := &parityRoutes[i]
		if r.endpoint.ID == endpoint.ID && pathMatches(r.path, path) && (mock == nil || literalSegments(r.path) > literalSegments(mock.path)) {
			mock = r
		}
	}
	switch {
	case reply != nil:
		if _, err := api.DecodeAnswer(endpoint.ID, []byte(*reply)); err != nil {
			return parityAnswer{status: "200 OK", body: *reply, problem: "the reply for " + endpoint.ID + " is not its contract type: " + err.Error()}
		}
		return parityAnswer{status: "200 OK", body: *reply}
	case mock == nil:
		return parityAnswer{status: "200 OK", body: "{}", problem: endpoint.ID + " has no mock in parityRoutes"}
	}
	return parityAnswer{status: "200 OK", body: mock.body, sse: endpoint.SSE}
}

type parityCase struct {
	Line      string          `json:"-"`
	Test      string          `json:"test"`
	Argv      []string        `json:"argv"`
	Agent     bool            `json:"agent"`
	Reply     *string         `json:"reply"`
	Malformed bool            `json:"malformed"`
	Ping      *parityPing     `json:"ping"`
	Code      *int            `json:"code"`
	Stdout    json.RawMessage `json:"stdout"`
	Stderr    json.RawMessage `json:"stderr"`
	Reqs      json.RawMessage `json:"requests"`
}

type parityPing struct {
	Status   string `json:"status"`
	Body     string `json:"body"`
	Failures int    `json:"failures"`
}

type fakeVibestd struct {
	listener net.Listener
	mu       sync.Mutex
	seen     [][4]string
	problems []string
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
	s.seen = append(s.seen, [4]string{request.Method, request.Route, request.Body, request.Headers["prefer"]})
	s.mu.Unlock()
	if request.Route == "/api/server/ping" && *failures > 0 {
		*failures--
		_ = testkit.WriteJSONResponse(conn, pingStatus, pingBody)
		return true
	}
	got := answer(request.Method, request.Route, version, reply)
	if got.problem != "" && request.Method != "" {
		s.mu.Lock()
		s.problems = append(s.problems, got.problem)
		s.mu.Unlock()
	}
	if got.body == "" {
		_ = testkit.WriteHTTP(conn, got.status, "application/json", "")
		return true
	}
	if got.sse {
		_ = testkit.WriteHTTP(conn, got.status, "text/event-stream", "data: "+got.body+"\n\n")
		return true
	}
	_ = testkit.WriteJSONResponse(conn, got.status, got.body)
	return true
}

func (s *fakeVibestd) stop(t *testing.T) [][4]string {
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
	code      int
	stdout    string
	stderr    string
	requests  []any
	preferred []string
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
	if !c.Malformed {
		for _, problem := range server.problems {
			t.Errorf("%s %v: %s", c.Test, c.Argv, problem)
		}
	}
	n := normalizer{root: root, bin: bin, version: version}
	result := parityResult{code: got.Code, stdout: n.apply(got.Stdout), stderr: n.apply(got.Stderr), requests: []any{}}
	for _, request := range seen {
		result.requests = append(result.requests, []any{n.apply(request[0]), n.apply(request[1]), normalizeBody(n.apply(request[2]))})
		if request[3] != "" {
			result.preferred = append(result.preferred, request[0]+" "+request[1]+" "+request[3])
		}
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
