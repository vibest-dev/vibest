package cli

import (
	"bufio"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func (h *harness) configCall(t *testing.T, args []string, status, body string) (outcome, testkit.Request) {
	t.Helper()
	out, requests := h.mockScript(t, args, ok200(pingWith("0.0.1", `"projectClone":true`)), reply(status, body))
	if len(requests) != 2 || requests[0].Route != "/api/server/ping" {
		t.Fatalf("want ping then one request, got %+v", requests)
	}
	return out, requests[1]
}

func configServe(t *testing.T, socket string, connections int, answer func(testkit.Request) (string, string, string)) chan []testkit.Request {
	t.Helper()
	_ = os.Remove(socket)
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan []testkit.Request, 1)
	go func() {
		defer listener.Close()
		var seen []testkit.Request
		defer func() { done <- seen }()
		_ = listener.(*net.UnixListener).SetDeadline(time.Now().Add(mockAcceptTimeout))
		for range connections {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
			seen = append(seen, request)
			status, contentType, body := answer(request)
			_ = testkit.WriteHTTP(conn, status, contentType, body)
			_ = conn.Close()
		}
	}()
	return done
}

func configField(t *testing.T, body string, path ...string) any {
	t.Helper()
	value, err := sock.ParseJSON([]byte(body))
	if err != nil {
		t.Fatalf("parse %q: %v", body, err)
	}
	for _, key := range path {
		entry, ok := value.(*sock.Object)
		if !ok {
			t.Fatalf("%q: no object at %q", body, key)
		}
		value, _ = entry.Get(key)
	}
	return value
}

func configJSON(t *testing.T, body string, path ...string) string {
	t.Helper()
	return sock.JSON(configField(t, body, path...))
}

func configWant(t *testing.T, got outcome, code int, stdout, stderr string) {
	t.Helper()
	if got.Code != code || got.Stdout != stdout || got.Stderr != stderr {
		t.Fatalf("got %+v, want code %d stdout %q stderr %q", got, code, stdout, stderr)
	}
}

func TestProjectCreateAddMoveAndArchiveMatchContract(t *testing.T) {
	h := newHarness(t, false)
	canonical, err := filepath.EvalSymlinks(h.workdir)
	if err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{
		{"project", "create", "/tmp/c", "--from", "/a"},
		{"project", "add"},
		{"project", "move", "/old"},
		{"project", "archive"},
	} {
		out := h.run(t, args, "VIBEST_SESSION_ID=ses_agent1")
		if out.Code != 1 || !strings.HasPrefix(out.Stderr, "Forbidden: an agent may not run vibest project "+args[1]+".") {
			t.Fatalf("%v: %+v", args, out)
		}
	}

	out, req := h.configCall(t, []string{"project", "create", "/tmp/combo", "--from", "/src/app"}, "200 OK",
		`{"directory":"/tmp/combo","folders":[{"name":"app","source":"/src/app","path":"/tmp/combo/app","branch":"main","url":null,"uncommitted":[" M a.ts","?? b.ts"]}]}`)
	configWant(t, out, 0,
		"{\"directory\":\"/tmp/combo\",\"folders\":[{\"name\":\"app\",\"source\":\"/src/app\",\"path\":\"/tmp/combo/app\",\"branch\":\"main\",\"url\":null,\"uncommitted\":[\" M a.ts\",\"?? b.ts\"]}]}\n",
		"warning: /src/app: uncommitted changes were not copied:\n   M a.ts\n  ?? b.ts\n")
	if req.Method != "POST" || req.Route != "/api/project" || req.Body != `{"directory":"/tmp/combo","repositories":["/src/app"]}` {
		t.Fatalf("create request %+v", req)
	}

	out, req = h.configCall(t, []string{"project", "add", "sub/repo"}, "200 OK", `{"projectId":"prj_12345678","directory":"/x","archivedAt":null,"repositories":[]}`)
	configWant(t, out, 0, `{"projectId":"prj_12345678","directory":"/x","archivedAt":null,"repositories":[]}`+"\n", "")
	if req.Method != "POST" || req.Route != "/api/project/location" || req.Body != `{"directory":"`+canonical+`/sub/repo"}` {
		t.Fatalf("add request %+v", req)
	}

	out, req = h.configCall(t, []string{"project", "move", "old-repo"}, "200 OK",
		`{"projectId":"prj_12345678","from":"/old","to":"/new","repaired":[],"manual":["git worktree repair /ext"]}`)
	if out.Code != 0 || out.Stderr != "a worktree of yours still names the old place; to repair it, run: git worktree repair /ext\n" {
		t.Fatalf("move %+v", out)
	}
	if req.Method != "PATCH" || req.Route != "/api/project/location" || configField(t, req.Body, "from") != canonical+"/old-repo" {
		t.Fatalf("move request %+v", req)
	}

	out, req = h.configCall(t, []string{"project", "archive", "prj_12345678", "--force"}, "200 OK",
		`{"projectId":"prj_12345678","archivedSessionIds":[],"keptWorktrees":["/wt/dirty"],"pausedAutomationIds":[]}`)
	if out.Code != 0 || out.Stderr != "kept /wt/dirty: it has changes; remove it yourself once you no longer need them\n" {
		t.Fatalf("archive %+v", out)
	}
	if req.Method != "POST" || req.Route != "/api/project/prj_12345678/archive" || req.Body != `{"force":true}` {
		t.Fatalf("archive request %+v", req)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestProjectCloneStreamsSSEProgressAndHandlesFailures(t *testing.T) {
	h := newHarness(t, false)
	cloneServer := func(sse string) chan []testkit.Request {
		return configServe(t, h.sock, 2, func(request testkit.Request) (string, string, string) {
			if request.Route == "/api/server/ping" {
				return "200 OK", "application/json", pingWith("0.0.1", `"projectClone":true`)
			}
			return "200 OK", "text/event-stream", sse
		})
	}

	done := cloneServer("data: {\"progress\":\"Cloning into 'repo'...\"}\n\n" +
		"data: {\"progress\":\"Receiving objects: 100%\"}\n\n" +
		"data: {\"projectId\":\"prj_clone1234\",\"directory\":\"/code/repo\"}\n\n")
	out := h.run(t, []string{"project", "clone", "https://example.com/repo.git", "--machine", "mini", "--directory", "custom"})
	seen := <-done
	configWant(t, out, 0, "{\"projectId\":\"prj_clone1234\",\"directory\":\"/code/repo\"}\n", "Cloning into 'repo'...\nReceiving objects: 100%\n")
	if len(seen) != 2 || seen[1].Method != "POST" || seen[1].Route != "/api/project/clone" || seen[1].Body != `{"url":"https://example.com/repo.git","directory":"custom"}` || seen[1].Headers["vibest-machine"] != "mini" {
		t.Fatalf("clone requests %+v", seen)
	}

	done = cloneServer("data: {\"progress\":\"Cloning...\"}\n\n" +
		"event: effect/http-api/stream/failure\n" +
		"data: {\"_tag\":\"ProjectCloneFailed\",\"message\":\"target not empty\"}\n\n")
	failed := h.run(t, []string{"project", "clone", "https://example.com/repo.git"})
	<-done
	configWant(t, failed, 1, "", "ProjectCloneFailed: target not empty\n")
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestProjectLsEnforcesUserOnlyAndPrintsTheList(t *testing.T) {
	h := newHarness(t, false)
	refused := h.run(t, []string{"project", "ls"}, "VIBEST_SESSION_ID=ses_blocked")
	configWant(t, refused, 1, "", userOnlyRefusal("project ls", "ses_blocked")+"\n")

	list := `{"data":[{"projectId":"prj_1","directory":"/tmp/repo","archivedAt":null,"repositories":[]}],"cursor":{}}`
	out, req := h.mockOne(t, []string{"project", "ls", "--all"}, "200 OK", list)
	configWant(t, out, 0, list+"\n", "")
	if req.Route != "/api/project?archived=true" {
		t.Fatalf("route %q", req.Route)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestAPIStreamPrintsEachEventAsReceivedEvenALoneSurrogate(t *testing.T) {
	h := newHarness(t, false)
	event := `{"type":"session.updated","task":"` + strings.Repeat("a", 498) + `\ud83d…"}`
	done := configServe(t, h.sock, 2, func(request testkit.Request) (string, string, string) {
		if request.Route == "/api/server/ping" {
			return "200 OK", "application/json", pingWith("0.0.1", `"events":true`)
		}
		return "200 OK", "text/event-stream", "data: " + event + "\n\n"
	})
	out := h.run(t, []string{"api", "event.subscribe"})
	<-done
	configWant(t, out, 0, event+"\n", "")
}
