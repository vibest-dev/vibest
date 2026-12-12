package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func TestMcpAddPayloadValidatesMutuallyExclusiveInputs(t *testing.T) {
	if _, problem := mcpAddPayload(mcpAddOptions{args: []string{"npx"}, url: new("https://example.com")}); problem != "Provide either --url or a local command, not both" {
		t.Errorf("both kinds: %q", problem)
	}
	if _, problem := mcpAddPayload(mcpAddOptions{}); problem != "Provide either --url or a local command (-- <cmd> <args...>)" {
		t.Errorf("neither kind: %q", problem)
	}
	remote, _ := mcpAddPayload(mcpAddOptions{url: new("https://mcp.example.com"), bearerToken: new("secret"), idleTimeout: new(int64(1000)), exposure: new(api.McpExposureModeDirect)})
	if got, want := sock.JSON(remote), `{"type":"remote","url":"https://mcp.example.com","bearerToken":"secret","exposure":"direct","idleTimeoutMs":1000}`; got != want {
		t.Errorf("remote %s", got)
	}
	local, _ := mcpAddPayload(mcpAddOptions{args: []string{"npx", "srv"}, cwd: new("/tmp"), exposure: new(api.McpExposureModeSkill)})
	if got, want := sock.JSON(local), `{"type":"local","command":["npx","srv"],"directory":"/tmp","exposure":"skill"}`; got != want {
		t.Errorf("local %s", got)
	}
}

func TestParseCallTargetHandlesDottedAndPositionalForms(t *testing.T) {
	str := func(p *string) string {
		if p == nil {
			return "<none>"
		}
		return *p
	}
	cases := []struct {
		server      string
		tool, json  *string
		want        [3]string
		wantProblem string
	}{
		{"github.create_issue", new(`{"a":1}`), nil, [3]string{"github", "create_issue", `{"a":1}`}, ""},
		{"github.create_issue", nil, nil, [3]string{"github", "create_issue", "<none>"}, ""},
		{"a.b", new("tool"), new("{}"), [3]string{"a.b", "tool", "{}"}, ""},
		{"github", new("list"), new("{}"), [3]string{"github", "list", "{}"}, ""},
		{"github", nil, nil, [3]string{}, "Specify <server> <tool> [json] or <server.tool> [json]"},
		{"github", new("   "), nil, [3]string{}, "Specify <server> <tool> [json] or <server.tool> [json]"},
	}
	for _, c := range cases {
		server, tool, arguments, problem := parseCallTarget(c.server, c.tool, c.json)
		if problem != c.wantProblem {
			t.Errorf("%q: problem %q", c.server, problem)
			continue
		}
		if problem == "" && [3]string{server, tool, str(arguments)} != c.want {
			t.Errorf("%q: got %q %q %q", c.server, server, tool, str(arguments))
		}
	}
}

func TestMcpGetTypesInputErrorsAndRemoveMatchContract(t *testing.T) {
	h := newHarness(t, false)
	for _, c := range []struct {
		args []string
		want string
	}{
		{[]string{"mcp", "get", "fs", "--events", "--skills"}, "InvalidInput: Specify at most one of --events or --skills\n"},
		{[]string{"mcp", "get", "fs", "read", "--events"}, "InvalidInput: --events and --skills cannot be combined with a <tool> argument\n"},
	} {
		configWant(t, h.run(t, c.args), 1, "", c.want)
	}

	types, req := h.mockOne(t, []string{"mcp", "types"}, "200 OK", `{"declarations":"declare const x: number;","servers":[],"toolCount":0}`)
	configWant(t, types, 0, "declare const x: number;\n", "")
	if req.Route != "/api/codemode/declarations" {
		t.Fatalf("route %q", req.Route)
	}

	tools := `{"data":[{"server":"fs","name":"read","description":"Read file","signature":"read()","inputSchema":{}}],"cursor":{}}`
	listed, req := h.mockOne(t, []string{"mcp", "get", "fs"}, "200 OK", tools)
	configWant(t, listed, 0, tools+"\n", "")
	if req.Route != "/api/mcp/tool?server=fs" {
		t.Fatalf("route %q", req.Route)
	}

	removed, req := h.mockOne(t, []string{"mcp", "rm", "fs"}, "204 No Content", "")
	configWant(t, removed, 0, `{"removed":"fs"}`+"\n", "")
	if req.Method != "DELETE" || req.Route != "/api/mcp/server/fs" {
		t.Fatalf("remove request %+v", req)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestMcpEventListPrintsThePage(t *testing.T) {
	h := newHarness(t, false)
	body := `{"data":[{"name":"push","description":null,"delivery":["sse"],"inputSchema":null,"payloadSchema":null}],"cursor":{"next":"n"}}`
	out, req := h.mockOne(t, []string{"mcp", "get", "fs", "--events"}, "200 OK", body)
	configWant(t, out, 0, body+"\n", "")
	if req.Method != "GET" || req.Route != "/api/mcp/server/fs/event" || h.sentinelRan() {
		t.Fatalf("%+v", req)
	}
}

func TestMcpOpsCommandsMatchContract(t *testing.T) {
	h := newHarness(t, false)
	out, req := h.configCall(t, []string{"mcp", "add", "fs", "--working-directory", "/work", "--", "npx", "-y", "srv"}, "200 OK",
		`{"name":"fs","type":"local","exposure":"skill","status":{"type":"pending"},"toolCount":0,"command":["npx","-y","srv"]}`)
	configWant(t, out, 0, `{"name":"fs","type":"local","exposure":"skill","status":{"type":"pending"},"toolCount":0,"command":["npx","-y","srv"]}`+"\n", "")
	if req.Method != "PUT" || req.Route != "/api/mcp/server/fs" || req.Body != `{"type":"local","command":["npx","-y","srv"],"directory":"/work"}` {
		t.Fatalf("add request %+v", req)
	}

	out, req = h.configCall(t, []string{"mcp", "search", "read"}, "200 OK", `{"data":[],"cursor":{}}`)
	configWant(t, out, 0, `{"data":[],"cursor":{}}`+"\n", "")
	if req.Route != "/api/mcp/tool/search?query=read" {
		t.Fatalf("search route %q", req.Route)
	}

	out, req = h.configCall(t, []string{"mcp", "read", "fs", "skill://fs/doc"}, "200 OK",
		`{"uri":"skill://fs/doc","contents":[{"uri":"skill://fs/doc","mimeType":"text/markdown","text":"hi"}]}`)
	configWant(t, out, 0, `{"uri":"skill://fs/doc","contents":[{"uri":"skill://fs/doc","mimeType":"text/markdown","text":"hi"}]}`+"\n", "")
	if req.Method != "POST" || req.Route != "/api/mcp/server/fs/resource/read" {
		t.Fatalf("read request %+v", req)
	}

	out, req = h.configCall(t, []string{"mcp", "call", "fs.read_file", `{"path":"a"}`}, "200 OK", `{"isError":false,"content":[{"type":"text","text":"ok"}],"truncated":null}`)
	if out.Code != 0 || req.Method != "POST" || req.Route != "/api/mcp/server/fs/tool/read_file/call" || configField(t, req.Body, "arguments", "path") != "a" {
		t.Fatalf("call %+v %+v", out, req)
	}

	out, req = h.configCall(t, []string{"mcp", "exec", "--code-file", "script.js", "--input", `{"n":41}`, "--server", "fs", "--timeout-ms", "5000"}, "200 OK",
		`{"outcome":"succeeded","value":42,"logs":[],"calls":[],"storeWrites":{"set":{},"delete":[]}}`)
	if out.Code != 0 || req.Method != "POST" || req.Route != "/api/codemode/execute" {
		t.Fatalf("exec %+v %+v", out, req)
	}
	if configField(t, req.Body, "codeFile") != "script.js" || configJSON(t, req.Body, "bindings", "input", "n") != "41" ||
		configJSON(t, req.Body, "servers") != `["fs"]` || configJSON(t, req.Body, "limits", "timeoutMs") != "5000" {
		t.Fatalf("exec body %s", req.Body)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}
