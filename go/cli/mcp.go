package cli

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func mcpCommand() *Command {
	return &Command{
		Name:                "mcp",
		About:               "MCP servers, tools, resources and CodeMode",
		LongAbout:           "Manage MCP servers, tools, SEP-2640 skills, SEP-3415 events, and resources",
		SubcommandRequired:  true,
		ArgRequiredElseHelp: true,
		Subcommands: []*Command{
			{
				Name:  "ls",
				About: "List MCP servers, inspect a server (tools/skills/events), or describe one tool",
				Args: []*Arg{
					{ID: "server", Help: "Optional server name", ValueName: "SERVER"},
					{ID: "tool", Help: "Optional tool name to describe", ValueName: "TOOL"},
					{ID: "events", Long: "events", Help: "List only SEP-3415 event types for the server", Action: SetTrue},
					{ID: "skills", Long: "skills", Help: "List only SEP-2640 skills for the server", Action: SetTrue},
					{ID: "types", Long: "types", Help: "Print TypeScript declarations for CodeMode (all servers or one server)", Action: SetTrue},
				},
				Run: mcpLs,
			},
			{
				Name:  "add",
				About: "Add or update a local or remote MCP server in ~/.vibest/mcp.json",
				Args: []*Arg{
					{ID: "server", Help: "Server name", ValueName: "SERVER", Required: true, AllowNegative: true},
					{ID: "args", Help: "Local MCP server command and arguments after -- (for example: vibest mcp add fs -- npx -y @modelcontextprotocol/server-filesystem /dir)", ValueName: "COMMAND", Action: Append, Min: 1, Max: Unbounded, Last: true},
					{ID: "url", Long: "url", Help: "Remote MCP server URL", ValueName: "URL"},
					{ID: "cwd", Long: "cwd", Help: "Working directory for a local MCP server", ValueName: "CWD"},
					{ID: "exposure", Long: "exposure", Help: "Tool exposure mode: skill, router, or direct (default skill)", ValueName: "EXPOSURE", Choices: []string{"skill", "router", "direct"}},
					{ID: "bearer_token", Long: "bearer-token", Help: "Bearer token or !command for a remote MCP server", ValueName: "BEARER_TOKEN"},
					{ID: "idle_timeout", Long: "idle-timeout", Help: "Idle timeout in milliseconds before scale-to-zero eviction", ValueName: "integer", AllowNegative: true, Validate: integerValue},
				},
				Run: mcpAdd,
			},
			{
				Name:    "remove",
				About:   "Remove a configured MCP server and stop its connection",
				Aliases: []string{"rm"},
				Args: []*Arg{
					{ID: "server", Help: "Server name", ValueName: "SERVER", Required: true, Validate: nonEmpty},
				},
				Run: mcpRemove,
			},
			{
				Name:  "search",
				About: "Search cached MCP tools across all configured servers",
				Args: []*Arg{
					{ID: "query", Help: "Search text", ValueName: "QUERY", Required: true},
				},
				Run: mcpSearch,
			},
			{
				Name:  "read",
				About: "Read a SEP-2640 skill:// URI (with SHA-256 verification) or MCP resource",
				Args: []*Arg{
					{ID: "server", Help: "Server name", ValueName: "SERVER", Required: true},
					{ID: "uri", Help: "Resource or skill:// URI", ValueName: "URI", Required: true},
				},
				Run: mcpRead,
			},
			{
				Name:  "call",
				About: "Invoke an MCP tool (<server> <tool> [json] or <server.tool> [json])",
				Args: []*Arg{
					{ID: "server", Help: "Server name or server.tool", ValueName: "SERVER", Required: true},
					{ID: "tool", Help: "Tool name (or JSON object when using server.tool)", ValueName: "TOOL"},
					{ID: "json", Help: "JSON object of tool arguments", ValueName: "JSON"},
				},
				Run: mcpCall,
			},
			{
				Name:  "exec",
				About: "Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools",
				Args: []*Arg{
					{ID: "code", Help: "JavaScript async body to execute", ValueName: "CODE"},
					{ID: "file", Long: "file", Help: "Read JavaScript source from a file path", ValueName: "FILE"},
					{ID: "input", Long: "input", Help: "JSON value bound to the global `input` variable", ValueName: "INPUT"},
					{ID: "servers", Long: "server", Help: "Restrict mounted MCP servers (repeat for multiple servers)", ValueName: "SERVERS", Action: Append},
					{ID: "timeout", Long: "timeout", Help: "Execution timeout in milliseconds (default 30000)", ValueName: "integer", AllowNegative: true, Validate: integerValue},
				},
				Run: mcpExec,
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
	entry, ok := stripObjectNulls(value, "title", "instructions", "capabilities", "pooled", "codemode", "disabled", "url", "command")
	if ok {
		stripNestedNulls(entry, "status", "requiredScope")
	}
	return value, ok
}

func transformServerList(value any) (any, bool) {
	list, ok := value.([]any)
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

func transformToolInfo(value any) (any, bool) {
	_, ok := stripObjectNulls(value, "title", "description", "outputSchema", "annotations")
	return value, ok
}

func transformToolList(value any) (any, bool) {
	return stripListNulls(value, "title", "description", "outputSchema", "annotations")
}

func transformEventList(value any) (any, bool) {
	return stripListNulls(value, "description", "delivery", "inputSchema", "payloadSchema")
}

func transformSkillList(value any) (any, bool) {
	list, ok := value.([]any)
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
	return value, true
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

func mcpConfigError(message string) int {
	WriteStderrLine("McpConfigError: " + message)
	return 1
}

func mcpLs(m *Matches) int {
	server, tool := m.Optional("server"), m.Optional("tool")
	events, skills, types := m.Flag("events"), m.Flag("skills"), m.Flag("types")
	filters := 0
	for _, set := range []bool{events, skills, types} {
		if set {
			filters++
		}
	}
	switch {
	case filters > 1:
		return mcpConfigError("Specify at most one of --events, --skills, or --types")
	case types && tool != nil:
		return mcpConfigError("--types cannot be combined with a <tool> argument")
	case server == nil && !types && (events || skills):
		return mcpConfigError("--events and --skills require a <server> argument")
	case server != nil && *server == "" || tool != nil && *tool == "":
		return mcpConfigError("server and tool names must not be empty")
	}
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	directory := queryParam{"directory", &caller.RepositoryRoot}
	if types {
		route := buildQuery("/api/codemode/declarations", directory, queryParam{"server", server})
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
	if server == nil {
		return executeGetJSONLine(buildQuery("/api/mcp", directory), transformServerList)
	}
	encoded := sock.EncodeURIComponent(*server)
	switch {
	case tool != nil:
		return executeGetJSONLine(buildQuery("/api/mcp/"+encoded+"/tools/"+sock.EncodeURIComponent(*tool), directory), transformToolInfo)
	case events:
		return executeGetJSONLine(buildQuery("/api/mcp/"+encoded+"/events", directory), transformEventList)
	case skills:
		return executeGetJSONLine(buildQuery("/api/mcp/"+encoded+"/skills", directory), transformSkillList)
	}
	return mcpInspect(caller, *server, directory)
}

func mcpInspect(caller CallerContext, server string, directory queryParam) int {
	encoded := sock.EncodeURIComponent(server)
	body, err := requestAt(caller, "GET", buildQuery("/api/mcp/tools", queryParam{"server", &server}, directory))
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
		body, err := requestAt(caller, "GET", buildQuery(route, directory))
		if err != nil {
			return []any{}, true
		}
		parsed, err := sock.ParseJSON(body)
		if err != nil {
			return nil, false
		}
		return transform(parsed)
	}
	skillItems, ok := optional("/api/mcp/"+encoded+"/skills", transformSkillList)
	var eventItems any
	if ok {
		eventItems, ok = optional("/api/mcp/"+encoded+"/events", transformEventList)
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
	return api.McpServerConfig{Local: &api.McpServerConfigLocal{Command: server.args, Cwd: server.cwd, Exposure: server.exposure, IdleTimeoutMs: idle}}, ""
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
	options := mcpAddOptions{args: m.Values("args"), url: m.Optional("url"), cwd: m.Optional("cwd"), bearerToken: m.Optional("bearer_token")}
	if exposure, ok := m.Value("exposure"); ok {
		options.exposure = new(api.McpExposureMode(exposure))
	}
	if idle, ok := m.Int("idle_timeout"); ok {
		options.idleTimeout = &idle
	}
	payload, problem := mcpAddPayload(options)
	if problem != "" {
		return mcpConfigError(problem)
	}
	if server == "" || options.url != nil && *options.url == "" {
		return mcpConfigError("Server name and URL must not be empty")
	}
	route := "/api/mcp/" + sock.EncodeURIComponent(server)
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
	return executeMutatingVoid("DELETE", "/api/mcp/"+sock.EncodeURIComponent(server), func() bool {
		return writeJSONLine(sock.NewObject().Set("removed", server))
	})
}

func mcpSearch(m *Matches) int {
	query, _ := m.Value("query")
	directory, ok := currentDirectory()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	params := api.McpSearchQuery{Q: query, Directory: &directory}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.GetJSONQuery(api.EndpointMcpSearch.Path, params, &raw); err != nil {
			return 1, err
		}
		return writeTransformedJSON(raw, transformToolList)
	})
}

func mcpRead(m *Matches) int {
	server, _ := m.Value("server")
	uri, _ := m.Value("uri")
	if server == "" {
		return mcpConfigError("Server name must not be empty")
	}
	directory, ok := currentDirectory()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	route := "/api/mcp/" + sock.EncodeURIComponent(server) + "/resources/read"
	payload := api.McpReadRequest{Uri: uri, Directory: &directory}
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
		return mcpConfigError(problem)
	}
	var arguments map[string]json.RawMessage
	if text != nil && strings.TrimSpace(*text) != "" {
		parsed, ok := parseJSONObject(*text)
		if !ok {
			return mcpConfigError("Tool arguments must be a JSON object")
		}
		arguments = parsed
	}
	if server == "" {
		return mcpConfigError("Server name must not be empty")
	}
	directory, ok := currentDirectory()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	route := "/api/mcp/" + sock.EncodeURIComponent(server) + "/tools/" + sock.EncodeURIComponent(tool) + "/call"
	payload := api.McpCallRequest{Arguments: arguments, Directory: &directory}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.PostJSON(route, payload, &raw); err != nil {
			return 1, err
		}
		return writeTransformedJSON(raw, transformCallResult)
	})
}

func readSourceFile(path string) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", errors.New(sock.OSErrorText(err))
	}
	if !utf8.Valid(data) {
		return "", errors.New("stream did not contain valid UTF-8")
	}
	return string(data), nil
}

func mcpExec(m *Matches) int {
	code := m.Optional("code")
	if file, ok := m.Value("file"); ok {
		resolved, ok := resolveFromCwd(file)
		if !ok {
			WriteStderrLine(noCurrentDir)
			return 1
		}
		content, err := readSourceFile(resolved)
		if err != nil {
			return mcpConfigError("Failed to read " + file + ": " + err.Error())
		}
		code = &content
	}
	if code == nil || strings.TrimSpace(*code) == "" {
		return mcpConfigError("Provide JavaScript code or --file <script.js>")
	}
	var bindings map[string]json.RawMessage
	if input, ok := m.Value("input"); ok && strings.TrimSpace(input) != "" {
		decoded, ok := parseJSONValue(input)
		if !ok {
			return mcpConfigError("Invalid --input JSON value")
		}
		bindings = map[string]json.RawMessage{"input": decoded}
	}
	timeout, hasTimeout := m.Int("timeout")
	if hasTimeout && (timeout < 1 || timeout > maxCodeModeTimeoutMs) {
		return mcpConfigError(fmt.Sprintf("--timeout must be between 1 and %d", maxCodeModeTimeoutMs))
	}
	directory, ok := currentDirectory()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	payload := api.CodeModeExecuteRequest{Code: *code, Directory: &directory, Bindings: bindings}
	if servers := m.Values("servers"); len(servers) > 0 {
		payload.Servers = servers
	}
	httpTimeout := api.DefaultTimeout
	if hasTimeout {
		payload.Limits = &api.CodeModeExecutionLimits{TimeoutMs: &timeout}
		httpTimeout = max(httpTimeout, time.Duration(timeout+30_000)*time.Millisecond)
	}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.WithTimeout(httpTimeout).PostJSON(api.EndpointCodemodeExecute.Path, payload, &raw); err != nil {
			return 1, err
		}
		return writeTransformedJSON(raw, transformExecResult)
	})
}
