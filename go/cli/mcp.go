package cli

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func mcpCommand() *Command {
	return &Command{
		Name:      "mcp",
		About:     "MCP servers, tools, resources and CodeMode",
		LongAbout: "Manage MCP servers, tools, SEP-2640 skills, SEP-3415 events, and resources",
		Subcommands: []*Command{
			{
				Name:    "ls",
				About:   "The configured MCP servers, as JSON: {data, cursor}",
				Run:     mcpLs,
				Returns: []string{"mcp.list"}, Spills: true,
			},
			{
				Name:  "get",
				About: "Inspect one MCP server (its tools, skills and events), or describe one of its tools",
				Args: []*Arg{
					{ID: "server", Help: "Server name", ValueName: "server", Required: true, Validate: nonEmpty},
					{ID: "tool", Help: "Tool name to describe", ValueName: "tool", Validate: nonEmpty},
					{ID: "events", Long: "events", Help: "List only the server's SEP-3415 event types, as JSON: {data, cursor}", Action: SetTrue},
					{ID: "skills", Long: "skills", Help: "List only the server's SEP-2640 skills, as JSON: {data, cursor}", Action: SetTrue},
				},
				Run:     mcpGet,
				Returns: []string{"mcp.tools", "mcp.describe", "mcp.events", "mcp.skills"}, Spills: true,
			},
			{
				Name:  "types",
				About: "Print TypeScript declarations for CodeMode, of every server or one",
				Args: []*Arg{
					{ID: "server", Help: "Only this server", ValueName: "server", Validate: nonEmpty},
				},
				Run:    mcpTypes,
				Prints: "plain text: TypeScript declarations of the CodeMode tools",
			},
			{
				Name:  "add",
				About: "Add or update a local or remote MCP server in ~/.vibest/mcp.json",
				Args: []*Arg{
					{ID: "server", Help: "Server name", ValueName: "server", Required: true},
					{ID: "args", Help: "Local MCP server command and arguments after -- (for example: vibest mcp add fs -- npx -y @modelcontextprotocol/server-filesystem /dir)", ValueName: "command", Action: Append, Min: 1, Max: Unbounded, Last: true},
					{ID: "url", Long: "url", Help: "Remote MCP server URL", ValueName: "url"},
					{ID: "working_directory", Long: "working-directory", Help: "Working directory for a local MCP server", ValueName: "directory"},
					{ID: "exposure", Long: "exposure", Help: "Tool exposure mode: skill, router, or direct (default skill)", ValueName: "exposure", Choices: []string{"skill", "router", "direct"}},
					{ID: "bearer_token", Long: "bearer-token", Help: "Bearer token or !command for a remote MCP server", ValueName: "bearer-token"},
					{ID: "idle_timeout_ms", Long: "idle-timeout-ms", Help: "Idle timeout in milliseconds before scale-to-zero eviction", ValueName: "integer", Validate: integerValue},
				},
				Run:     mcpAdd,
				Returns: []string{"mcp.add"},
			},
			{
				Name:    "remove",
				About:   "Remove a configured MCP server and stop its connection",
				Aliases: []string{"rm"},
				Args: []*Arg{
					{ID: "server", Help: "Server name", ValueName: "server", Required: true, Validate: nonEmpty},
				},
				Run:     mcpRemove,
				Returns: []string{"Removed"},
			},
			{
				Name:  "search",
				About: "Search cached MCP tools across all configured servers",
				Args: []*Arg{
					{ID: "query", Help: "Search text", ValueName: "query", Required: true},
				},
				Run:     mcpSearch,
				Returns: []string{"mcp.search"},
			},
			{
				Name:  "read",
				About: "Read a SEP-2640 skill:// URI (with SHA-256 verification) or MCP resource",
				Args: []*Arg{
					{ID: "server", Help: "Server name", ValueName: "server", Required: true},
					{ID: "uri", Help: "Resource or skill:// URI", ValueName: "uri", Required: true},
				},
				Run:     mcpRead,
				Returns: []string{"mcp.read"},
			},
			{
				Name:  "call",
				About: "Invoke an MCP tool (<server> <tool> [json] or <server.tool> [json])",
				Args: []*Arg{
					{ID: "server", Help: "Server name or server.tool", ValueName: "server", Required: true},
					{ID: "tool", Help: "Tool name (or JSON object when using server.tool)", ValueName: "tool"},
					{ID: "json", Help: "JSON object of tool arguments", ValueName: "json"},
				},
				Run:     mcpCall,
				Returns: []string{"mcp.call"},
			},
			{
				Name:  "exec",
				About: "Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools (the codemode.execute operation)",
				Args: []*Arg{
					{ID: "code", Help: "JavaScript async body to execute", ValueName: "code"},
					{ID: "code_file", Long: "code-file", Help: "Name of a file in your codemode folder to run instead of inline code; vibestd reads it", ValueName: "file name"},
					{ID: "input", Long: "input", Help: "JSON value bound to the global `input` variable", ValueName: "input"},
					{ID: "servers", Long: "server", Help: "Restrict mounted MCP servers (repeat for multiple servers)", ValueName: "server", Action: Append},
					{ID: "timeout_ms", Long: "timeout-ms", Help: "Execution timeout in milliseconds (default 30000)", ValueName: "integer", Validate: integerValue},
				},
				Run:     mcpExec,
				Returns: []string{"codemode.execute"},
			},
		},
	}
}

const maxCodeModeTimeoutMs = 300_000

func stripObjectNulls(value any, keys ...string) (*sock.Object, bool) {
	entry, ok := value.(*sock.Object)
	if ok {
		stripNullFields(entry, keys...)
	}
	return entry, ok
}

func stripListNulls(value any, keys ...string) (any, bool) {
	if _, ok := value.([]any); !ok {
		return nil, false
	}
	return value, stripEachNulls(value, keys...)
}

func stripNestedNulls(entry *sock.Object, key string, keys ...string) {
	if nested, ok := entry.Get(key); ok {
		stripObjectNulls(nested, keys...)
	}
}

func stripNestedListNulls(entry *sock.Object, key string, keys ...string) bool {
	nested, _ := entry.Get(key)
	return stripEachNulls(nested, keys...)
}

func transformServerInfo(value any) (any, bool) {
	entry, ok := stripObjectNulls(value, "title", "instructions", "capabilities", "pool", "codemode", "disabled", "url", "command")
	if ok {
		stripNestedNulls(entry, "status", "requiredScope")
	}
	return value, ok
}

func transformServerList(value any) (any, bool) {
	list, ok := member(value, "data").([]any)
	if !ok {
		return nil, false
	}
	for _, item := range list {
		if _, ok := transformServerInfo(item); !ok {
			return nil, false
		}
	}
	return value, true
}

func wholePage(transform func(any) (any, bool)) func(any) (any, bool) {
	return func(value any) (any, bool) {
		_, ok := transform(value)
		return value, ok
	}
}

func transformToolInfo(value any) (any, bool) {
	_, ok := stripObjectNulls(value, "title", "description", "outputSchema", "annotations")
	return value, ok
}

func transformToolList(value any) (any, bool) {
	return stripListNulls(member(value, "data"), "title", "description", "outputSchema", "annotations")
}

func transformEventList(value any) (any, bool) {
	return stripListNulls(member(value, "data"), "description", "delivery", "inputSchema", "payloadSchema")
}

func transformSkillList(value any) (any, bool) {
	list, ok := member(value, "data").([]any)
	if !ok {
		return nil, false
	}
	for _, item := range list {
		entry, ok := item.(*sock.Object)
		if !ok {
			return nil, false
		}
		stripNestedNulls(entry, "frontmatter", "description")
		if !stripNestedListNulls(entry, "resources", "digest", "size") {
			return nil, false
		}
	}
	return list, true
}

func transformReadResult(value any) (any, bool) {
	entry, ok := stripObjectNulls(value, "truncated", "outputFile")
	return value, ok && stripNestedListNulls(entry, "contents", "mimeType", "text", "blob")
}

func transformCallResult(value any) (any, bool) {
	entry, ok := stripObjectNulls(value, "truncated", "outputFile")
	return value, ok && stripNestedListNulls(entry, "content", "uri")
}

func transformExecResult(value any) (any, bool) {
	entry, ok := stripObjectNulls(value, "truncated", "outputFile")
	if ok {
		stripNestedNulls(entry, "error", "name", "stack")
	}
	return value, ok
}

func invalidInput(message string) int {
	WriteStderrLine("InvalidInput: " + message)
	return 1
}

func mcpLs(m *Matches) int {
	return executeGetJSONLine(m, "/api/mcp", transformServerList)
}

func mcpTypes(m *Matches) int {
	route := buildQuery("/api/codemode/declarations", queryParam{"server", m.Optional("server")})
	return executeJSON("GET", route, nil, func(value any) bool {
		response, _ := value.(*sock.Object)
		declarations, _ := response.Get("declarations")
		text, ok := declarations.(string)
		if ok {
			WriteStdoutLine(text)
		}
		return ok
	})
}

func mcpGet(m *Matches) int {
	server, _ := m.Value("server")
	tool := m.Optional("tool")
	events, skills := m.Flag("events"), m.Flag("skills")
	switch {
	case events && skills:
		return invalidInput("Specify at most one of --events or --skills")
	case tool != nil && (events || skills):
		return invalidInput("--events and --skills cannot be combined with a <tool> argument")
	}
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	encoded := sock.EncodeURIComponent(server)
	switch {
	case tool != nil:
		return executeGetJSONLine(m, "/api/mcp/server/"+encoded+"/tool/"+sock.EncodeURIComponent(*tool), transformToolInfo)
	case events:
		return executeGetJSONLine(m, "/api/mcp/server/"+encoded+"/event", expectPage)
	case skills:
		return executeGetJSONLine(m, "/api/mcp/server/"+encoded+"/skill", wholePage(transformSkillList))
	}
	return mcpInspect(caller, server)
}

func mcpInspect(caller CallerContext, server string) int {
	encoded := sock.EncodeURIComponent(server)
	body, err := requestAt(caller, "GET", buildQuery("/api/mcp/tool", queryParam{"server", &server}))
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	parsed, err := sock.ParseJSON(body)
	tools, ok := transformToolList(parsed)
	if err != nil || !ok {
		WriteStderrLine("InvalidResponse: unexpected tool list payload")
		return 1
	}
	optional := func(route string, transform func(any) (any, bool)) (any, bool) {
		body, err := requestAt(caller, "GET", route)
		if err != nil {
			return []any{}, true
		}
		parsed, err := sock.ParseJSON(body)
		if err != nil {
			return nil, false
		}
		return transform(parsed)
	}
	skillItems, ok := optional("/api/mcp/server/"+encoded+"/skill", transformSkillList)
	var eventItems any
	if ok {
		eventItems, ok = optional("/api/mcp/server/"+encoded+"/event", transformEventList)
	}
	if !ok {
		WriteStderrLine(unexpectedPayload)
		return 1
	}
	writeJSONLine(sock.NewObject().Set("server", server).Set("tools", tools).Set("skills", skillItems).Set("events", eventItems))
	return 0
}

func mcpAddPayload(server mcpAddOptions) (api.McpServerConfig, string) {
	if server.url != nil && len(server.args) > 0 {
		return api.McpServerConfig{}, "Provide either --url or a local command, not both"
	}
	var idle *api.Float
	if server.idleTimeout != nil {
		idle = new(api.Float(*server.idleTimeout))
	}
	if server.url != nil {
		return api.McpServerConfig{Remote: &api.McpServerConfigRemote{Url: *server.url, BearerToken: server.bearerToken, Exposure: server.exposure, IdleTimeoutMs: idle}}, ""
	}
	if len(server.args) == 0 {
		return api.McpServerConfig{}, "Provide either --url or a local command (-- <cmd> <args...>)"
	}
	return api.McpServerConfig{Local: &api.McpServerConfigLocal{Command: server.args, Directory: server.cwd, Exposure: server.exposure, IdleTimeoutMs: idle}}, ""
}

type mcpAddOptions struct {
	args        []string
	url         *string
	cwd         *string
	exposure    *api.McpExposureMode
	bearerToken *string
	idleTimeout *int64
}

func mcpAdd(m *Matches) int {
	server, _ := m.Value("server")
	options := mcpAddOptions{args: m.Values("args"), url: m.Optional("url"), cwd: m.Optional("working_directory"), bearerToken: m.Optional("bearer_token")}
	if exposure, ok := m.Value("exposure"); ok {
		options.exposure = new(api.McpExposureMode(exposure))
	}
	if idle, ok := m.Int("idle_timeout_ms"); ok {
		options.idleTimeout = &idle
	}
	payload, problem := mcpAddPayload(options)
	if problem != "" {
		return invalidInput(problem)
	}
	if server == "" || options.url != nil && *options.url == "" {
		return invalidInput("Server name and URL must not be empty")
	}
	route := "/api/mcp/server/" + sock.EncodeURIComponent(server)
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.PutJSON(route, payload, &raw); err != nil {
			return 1, err
		}
		return writeTransformedJSON(raw, transformServerInfo)
	})
}

func mcpRemove(m *Matches) int {
	server, _ := m.Value("server")
	return executeMutatingVoid("DELETE", "/api/mcp/server/"+sock.EncodeURIComponent(server), func() bool {
		return writeJSONLine(sock.NewObject().Set("removed", server))
	})
}

func mcpSearch(m *Matches) int {
	query, _ := m.Value("query")
	params := api.McpSearchQuery{Query: query}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.GetJSONQuery(api.EndpointMcpSearch.Path, params, &raw); err != nil {
			return 1, err
		}
		return writeTransformedJSON(raw, wholePage(transformToolList))
	})
}

func mcpRead(m *Matches) int {
	server, _ := m.Value("server")
	uri, _ := m.Value("uri")
	if server == "" {
		return invalidInput("Server name must not be empty")
	}
	route := "/api/mcp/server/" + sock.EncodeURIComponent(server) + "/resource/read"
	payload := api.McpReadRequest{Uri: uri}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.PostJSON(route, payload, &raw); err != nil {
			return 1, err
		}
		return writeTransformedJSON(raw, transformReadResult)
	})
}

func parseCallTarget(server string, tool, arguments *string) (string, string, *string, string) {
	if dot := strings.IndexByte(server, '.'); dot > 0 && dot < len(server)-1 && arguments == nil {
		return server[:dot], server[dot+1:], tool, ""
	}
	if tool == nil || strings.TrimSpace(*tool) == "" {
		return "", "", nil, "Specify <server> <tool> [json] or <server.tool> [json]"
	}
	return server, *tool, arguments, ""
}

func parseJSONValue(text string) (json.RawMessage, bool) {
	value, err := sock.ParseJSON([]byte(text))
	if err != nil {
		return nil, false
	}
	return json.RawMessage(sock.JSON(value)), true
}

func parseJSONObject(text string) (map[string]json.RawMessage, bool) {
	value, err := sock.ParseJSON([]byte(text))
	entry, ok := value.(*sock.Object)
	if err != nil || !ok {
		return nil, false
	}
	out := make(map[string]json.RawMessage, entry.Len())
	for _, key := range entry.Keys() {
		item, _ := entry.Get(key)
		out[key] = json.RawMessage(sock.JSON(item))
	}
	return out, true
}

func mcpCall(m *Matches) int {
	rawServer, _ := m.Value("server")
	server, tool, text, problem := parseCallTarget(rawServer, m.Optional("tool"), m.Optional("json"))
	if problem != "" {
		return invalidInput(problem)
	}
	var arguments map[string]json.RawMessage
	if text != nil && strings.TrimSpace(*text) != "" {
		parsed, ok := parseJSONObject(*text)
		if !ok {
			return invalidInput("Tool arguments must be a JSON object")
		}
		arguments = parsed
	}
	if server == "" {
		return invalidInput("Server name must not be empty")
	}
	route := "/api/mcp/server/" + sock.EncodeURIComponent(server) + "/tool/" + sock.EncodeURIComponent(tool) + "/call"
	payload := api.McpCallRequest{Arguments: arguments}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.PostJSON(route, payload, &raw); err != nil {
			return 1, err
		}
		return writeTransformedJSON(raw, transformCallResult)
	})
}

func mcpExec(m *Matches) int {
	code := m.Optional("code")
	if code != nil && strings.TrimSpace(*code) == "" {
		code = nil
	}
	codeFile := m.Optional("code_file")
	if (code == nil) == (codeFile == nil) {
		return invalidInput("Provide JavaScript code or --code-file <file name>, not both")
	}
	var bindings map[string]json.RawMessage
	if input, ok := m.Value("input"); ok && strings.TrimSpace(input) != "" {
		decoded, ok := parseJSONValue(input)
		if !ok {
			return invalidInput("Invalid --input JSON value")
		}
		bindings = map[string]json.RawMessage{"input": decoded}
	}
	timeout, hasTimeout := m.Int("timeout_ms")
	if hasTimeout && (timeout < 1 || timeout > maxCodeModeTimeoutMs) {
		return invalidInput(fmt.Sprintf("--timeout-ms must be between 1 and %d", maxCodeModeTimeoutMs))
	}
	payload := api.CodeModeExecuteBody{Code: code, CodeFile: codeFile, Bindings: bindings}
	if servers := m.Values("servers"); len(servers) > 0 {
		payload.Servers = servers
	}
	httpTimeout := api.DefaultTimeout
	if hasTimeout {
		payload.Limits = &api.CodeModeExecutionLimits{TimeoutMs: &timeout}
		httpTimeout = max(httpTimeout, time.Duration(timeout+30_000)*time.Millisecond)
	}
	run := func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.WithTimeout(httpTimeout).PostJSON(api.EndpointCodemodeExecute.Path, payload, &raw); err != nil {
			return 1, err
		}
		return writeTransformedJSON(raw, transformExecResult)
	}
	if codeFile == nil {
		return runVibest(run)
	}
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	if !caller.locateProject() {
		return 1
	}
	return runVibestWithHeaders(caller.apiHeaders(), !caller.isSession(), run)
}

func stripEachNulls(items any, keys ...string) bool {
	list, ok := items.([]any)
	if !ok {
		return true
	}
	for _, item := range list {
		entry, ok := item.(*sock.Object)
		if !ok {
			return false
		}
		stripNullFields(entry, keys...)
	}
	return true
}
