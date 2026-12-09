package cli

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func TestMcpAddPayloadValidatesMutuallyExclusiveInputs(t *testing.T) {
	if _, problem := mcpAddPayload(mcpAddOptions{command: []string{"npx"}, url: new("https://example.com")}); problem != "Provide either --url or a local command, not both" {
		t.Errorf("both kinds: %q", problem)
	}
	if _, problem := mcpAddPayload(mcpAddOptions{}); problem != "Provide either --url or a local command (-- <cmd> <args...>)" {
		t.Errorf("neither kind: %q", problem)
	}
	remote, _ := mcpAddPayload(mcpAddOptions{url: new("https://mcp.example.com"), bearerToken: new("secret"), idleTimeoutMs: new(int64(1000)), exposure: new(api.McpExposureModeDirect)})
	if got, want := sock.JSON(remote), `{"type":"remote","url":"https://mcp.example.com","bearerToken":"secret","exposure":"direct","idleTimeoutMs":1000}`; got != want {
		t.Errorf("remote %s", got)
	}
	local, _ := mcpAddPayload(mcpAddOptions{command: []string{"npx", "srv"}, cwd: new("/tmp"), exposure: new(api.McpExposureModeSkill)})
	if got, want := sock.JSON(local), `{"type":"local","command":["npx","srv"],"cwd":"/tmp","exposure":"skill"}`; got != want {
		t.Errorf("local %s", got)
	}
}

func TestMcpCommandsPrintTheResponseUnchanged(t *testing.T) {
	h := newHarness(t, false)
	for _, c := range []struct {
		args          []string
		method, route string
		answer        string
	}{
		{[]string{"mcp", "list"}, "GET", "/api/mcp", `{"data":[{"name":"fs","title":null}],"cursor":{}}`},
		{[]string{"mcp", "tools", "--server", "fs"}, "GET", "/api/mcp/tool?server=fs", `{"data":[{"server":"fs","name":"read","title":null}],"cursor":{}}`},
		{[]string{"mcp", "describe", "fs", "read"}, "GET", "/api/mcp/server/fs/tool/read", `{"server":"fs","name":"read","title":null}`},
		{[]string{"mcp", "events", "fs"}, "GET", "/api/mcp/server/fs/event", `{"data":[{"name":"push","description":null}],"cursor":{}}`},
		{[]string{"mcp", "skills", "fs"}, "GET", "/api/mcp/server/fs/skill", `{"data":[],"cursor":{}}`},
		{[]string{"mcp", "search", "read"}, "GET", "/api/mcp/tool/search?q=read", `{"data":[],"cursor":{}}`},
		{[]string{"codemode", "declarations"}, "GET", "/api/codemode/declarations", `{"declarations":"declare const x: number;","servers":[],"toolCount":0}`},
	} {
		out, req := h.mockOne(t, c.args, "200 OK", c.answer)
		configWant(t, out, 0, c.answer+"\n", "")
		if req.Method != c.method || req.Route != c.route {
			t.Fatalf("%v: request %+v", c.args, req)
		}
	}

	read := `{"uri":"skill://fs/doc","contents":[{"uri":"skill://fs/doc","mimeType":"text/markdown","text":"hi","blob":null}],"truncated":null}`
	out, req := h.mockOne(t, []string{"mcp", "read", "fs", "skill://fs/doc", "--max-bytes", "100"}, "200 OK", read)
	configWant(t, out, 0, read+"\n", "")
	if req.Method != "POST" || req.Route != "/api/mcp/server/fs/resource/read" || req.Body != `{"uri":"skill://fs/doc","maxBytes":100}` {
		t.Fatalf("read request %+v", req)
	}

	called := `{"isError":false,"content":[{"type":"text","text":"ok","uri":null}],"truncated":null}`
	out, req = h.mockOne(t, []string{"mcp", "call", "fs", "read_file", `{"path":"a"}`}, "200 OK", called)
	configWant(t, out, 0, called+"\n", "")
	if req.Route != "/api/mcp/server/fs/tool/read_file/call" || req.Body != `{"arguments":{"path":"a"}}` {
		t.Fatalf("call request %+v", req)
	}
	if bad := h.run(t, []string{"mcp", "call", "fs", "read_file", "{bad"}); bad.Code != 2 || bad.Stdout != "" {
		t.Fatalf("arguments that are not JSON: %+v", bad)
	}

	removed, req := h.mockOne(t, []string{"mcp", "remove", "fs"}, "204 No Content", "")
	configWant(t, removed, 0, "", "")
	if req.Method != "DELETE" || req.Route != "/api/mcp/server/fs" {
		t.Fatalf("remove request %+v", req)
	}

	added := `{"name":"fs","type":"local","exposure":"skill","status":{"status":"pending"},"title":null,"toolCount":0,"command":["npx","-y","srv"]}`
	out, req = h.configCall(t, []string{"mcp", "add", "fs", "--cwd", "/work", "--idle-timeout-ms", "5", "--", "npx", "-y", "srv"}, "200 OK", added)
	configWant(t, out, 0, added+"\n", "")
	if req.Method != "PUT" || req.Route != "/api/mcp/server/fs" || req.Body != `{"type":"local","command":["npx","-y","srv"],"cwd":"/work","idleTimeoutMs":5}` {
		t.Fatalf("add request %+v", req)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestCodemodeExecuteSendsEachObjectFieldAsOneJSONFlag(t *testing.T) {
	h := newHarness(t, false)
	script := filepath.Join(h.dir, "script.js")
	if err := os.WriteFile(script, []byte("return input.n + 1;"), 0o644); err != nil {
		t.Fatal(err)
	}
	result := `{"ok":true,"value":42,"logs":[],"calls":[],"storeWrites":{"set":{},"delete":[]},"truncated":null}`
	out, req := h.configCall(t, []string{"codemode", "execute", "--file", script, "--bindings", `{"input":{"n":41}}`, "--servers", "fs", "--limits", `{"timeoutMs":5000}`}, "200 OK", result)
	configWant(t, out, 0, result+"\n", "")
	if req.Method != "POST" || req.Route != "/api/codemode/execute" {
		t.Fatalf("execute %+v", req)
	}
	if configField(t, req.Body, "code") != "return input.n + 1;" || configJSON(t, req.Body, "bindings", "input", "n") != "41" ||
		configJSON(t, req.Body, "servers") != `["fs"]` || configJSON(t, req.Body, "limits", "timeoutMs") != "5000" {
		t.Fatalf("execute body %s", req.Body)
	}
	for _, args := range [][]string{{"codemode", "execute", "1", "--bindings", "[1]"}, {"codemode", "execute", "1", "--limits", "5"}, {"codemode", "execute"}} {
		if got := h.run(t, args); got.Code != 1 || got.Stdout != "" {
			t.Fatalf("%v: %+v", args, got)
		}
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}
