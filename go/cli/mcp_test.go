package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func configTransformed(t *testing.T, transform func(any) (any, bool), raw string) string {
	t.Helper()
	value, err := sock.ParseJSON([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	shaped, ok := transform(value)
	if !ok {
		t.Fatalf("transform refused %s", raw)
	}
	return sock.JSON(shaped)
}

func TestStripOptionalNullFieldsAcrossMcpLsPayloads(t *testing.T) {
	cases := []struct {
		transform func(any) (any, bool)
		raw, want string
	}{
		{transformServerList,
			`{"data":[{"name":"fs","type":"local","exposure":"skill","status":{"type":"needs_auth","error":"login","requiredScope":null},"title":null,"instructions":null,"toolCount":1,"capabilities":null,"pool":null,"codemode":true,"disabled":null,"url":null,"command":["npx"]}],"cursor":{}}`,
			`{"data":[{"name":"fs","type":"local","exposure":"skill","status":{"type":"needs_auth","error":"login"},"toolCount":1,"codemode":true,"command":["npx"]}],"cursor":{}}`},
		{transformToolInfo,
			`{"server":"fs","name":"read","title":null,"description":"Read","signature":"read()","inputSchema":{},"outputSchema":null,"annotations":null}`,
			`{"server":"fs","name":"read","description":"Read","signature":"read()","inputSchema":{}}`},
		{transformEventList,
			`{"data":[{"name":"push","description":null,"delivery":["sse"],"inputSchema":null,"payloadSchema":null}],"cursor":{}}`,
			`[{"name":"push","delivery":["sse"]}]`},
		{transformSkillList,
			`{"data":[{"uri":"skill://a","frontmatter":{"name":"a","description":null},"resources":[{"uri":"skill://a/r","digest":null,"size":42}]}],"cursor":{}}`,
			`[{"uri":"skill://a","frontmatter":{"name":"a"},"resources":[{"uri":"skill://a/r","size":42}]}]`},
	}
	for _, c := range cases {
		if got := configTransformed(t, c.transform, c.raw); got != c.want {
			t.Errorf("got %s, want %s", got, c.want)
		}
	}
}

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

func TestTransformExecAndCallPreserveExplicitNullValues(t *testing.T) {
	if got, want := configTransformed(t, transformExecResult, `{"outcome":"succeeded","value":null,"logs":[],"calls":[],"storeWrites":{"set":{},"delete":[]},"truncated":null,"outputFile":null}`), `{"outcome":"succeeded","value":null,"logs":[],"calls":[],"storeWrites":{"set":{},"delete":[]}}`; got != want {
		t.Errorf("exec %s", got)
	}
	if got, want := configTransformed(t, transformCallResult, `{"isError":false,"structured":null,"content":[{"type":"media","data":"AA==","mimeType":"image/png","uri":null}],"truncated":null,"outputFile":null}`), `{"isError":false,"structured":null,"content":[{"type":"media","data":"AA==","mimeType":"image/png"}]}`; got != want {
		t.Errorf("call %s", got)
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

	inspect, requests := h.mockScript(t, []string{"mcp", "get", "fs"},
		ok200(`{"data":[{"server":"fs","name":"read","title":null,"description":"Read file","signature":"read()","inputSchema":{},"outputSchema":null,"annotations":null}],"cursor":{}}`),
		reply("502 Bad Gateway", `{"_tag":"McpToolCallFailed","server":"fs","tool":"skills","message":"unsupported"}`),
		ok200(`{"data":[{"name":"changed","description":null,"delivery":["sse"],"inputSchema":null,"payloadSchema":null}],"cursor":{}}`))
	configWant(t, inspect, 0, `{"server":"fs","tools":[{"server":"fs","name":"read","description":"Read file","signature":"read()","inputSchema":{}}],"skills":[],"events":[{"name":"changed","delivery":["sse"]}]}`+"\n", "")
	if len(requests) != 3 || requests[0].Route != "/api/mcp/tool?server=fs" || requests[1].Route != "/api/mcp/server/fs/skill" || requests[2].Route != "/api/mcp/server/fs/event" {
		t.Fatalf("requests %+v", requests)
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
		`{"name":"fs","type":"local","exposure":"skill","status":{"type":"pending"},"title":null,"toolCount":0,"command":["npx","-y","srv"]}`)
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
		`{"uri":"skill://fs/doc","contents":[{"uri":"skill://fs/doc","mimeType":"text/markdown","text":"hi","blob":null}],"truncated":null}`)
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
