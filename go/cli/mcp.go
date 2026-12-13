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
				About:   "The configured MCP servers",
				Run:     mcpLs,
				Returns: []string{"mcp.list"},
			},
			{
				Name:  "get",
				About: "One MCP server's tools as JSON; with --events or --skills its event types or skills instead; with a tool, that tool",
				Args: []*Arg{
					{ID: "server", Help: "Server name", ValueName: "server", Required: true, Validate: nonEmpty},
					{ID: "tool", Help: "Tool name to describe", ValueName: "tool", Validate: nonEmpty},
					{ID: "events", Long: "events", Help: "List only the server's SEP-3415 event types", Action: SetTrue, Conflicts: []string{"tool", "skills"}},
					{ID: "skills", Long: "skills", Help: "List only the server's SEP-2640 skills", Action: SetTrue, Conflicts: []string{"tool"}},
				},
				Run:     mcpGet,
				Returns: []string{"mcp.tools", "mcp.describe", "experimental.mcp.events", "experimental.mcp.skills"},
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
					{ID: "url", Long: "url", Help: "Remote MCP server URL", ValueName: "url", Conflicts: []string{"args"}},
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
				Run:    mcpRemove,
				Prints: "nothing; exit status 0 means it was removed",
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
				Returns: []string{"experimental.mcp.read"},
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
				About: "Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools (the experimental.codemode.execute operation)",
				Args: []*Arg{
					{ID: "code", Help: "JavaScript async body to execute", ValueName: "code", Conflicts: []string{"code_file"}},
					{ID: "code_file", Long: "code-file", Help: "Name of a file in your codemode folder to run instead of inline code; vibestd reads it", ValueName: "file name"},
					{ID: "input", Long: "input", Help: "JSON value bound to the global `input` variable", ValueName: "input"},
					{ID: "servers", Long: "server", Help: "Restrict mounted MCP servers (repeat for multiple servers)", ValueName: "server", Action: Append},
					{ID: "timeout_ms", Long: "timeout-ms", Help: "Execution timeout in milliseconds (default 30000)", ValueName: "integer", Validate: integerValue},
				},
				Run:     mcpExec,
				Returns: []string{"experimental.codemode.execute"},
			},
		},
	}
}

const maxCodeModeTimeoutMs = 300_000

func invalidInput(m *Matches, message string) int {
	return localUsage(m, "InvalidInput: "+message)
}

func mcpLs(m *Matches) int {
	return executeAnswerOn(m, nil, "GET", "/api/mcp", nil)
}

func mcpTypes(m *Matches) int {
	route := buildQuery("/api/experimental/codemode/declarations", queryParam{"server", m.Optional("server")})
	value, err := requestJSON(m, "GET", route, nil)
	if err != nil {
		return exitWith(err)
	}
	text, ok := member(value, "declarations").(string)
	if !ok {
		return exitText(unexpectedPayload)
	}
	WriteStdoutLine(text)
	return 0
}

func mcpGet(m *Matches) int {
	server, _ := m.Value("server")
	tool := m.Optional("tool")
	events, skills := m.Flag("events"), m.Flag("skills")
	encoded := sock.EncodeURIComponent(server)
	switch {
	case tool != nil:
		return executeAnswerOn(m, nil, "GET", "/api/mcp/server/"+encoded+"/tool/"+sock.EncodeURIComponent(*tool), nil)
	case events:
		return executeAnswerOn(m, nil, "GET", "/api/experimental/mcp/server/"+encoded+"/event", nil)
	case skills:
		return executeAnswerOn(m, nil, "GET", "/api/experimental/mcp/server/"+encoded+"/skill", nil)
	}
	return executeAnswer(m, "GET", buildQuery("/api/mcp/tool", queryParam{"server", &server}), nil)
}

func mcpAddPayload(server mcpAddOptions) (api.McpServerConfig, string) {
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
		return invalidInput(m, problem)
	}
	if server == "" || options.url != nil && *options.url == "" {
		return invalidInput(m, "Server name and URL must not be empty")
	}
	route := "/api/mcp/server/" + sock.EncodeURIComponent(server)
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		return printAnswered(client.Answer("PUT", route, nil, payload))
	})
}

func mcpRemove(m *Matches) int {
	server, _ := m.Value("server")
	return executeMutatingVoid(m, "DELETE", "/api/mcp/server/"+sock.EncodeURIComponent(server))
}

func mcpSearch(m *Matches) int {
	query, _ := m.Value("query")
	params := api.McpSearchQuery{Query: query}
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		return printAnswered(client.Answer("GET", api.EndpointMcpSearch.Path, api.QueryPairs(params), nil))
	})
}

func mcpRead(m *Matches) int {
	server, _ := m.Value("server")
	uri, _ := m.Value("uri")
	if server == "" {
		return invalidInput(m, "Server name must not be empty")
	}
	route := "/api/experimental/mcp/server/" + sock.EncodeURIComponent(server) + "/resource/read"
	payload := api.ExperimentalMcpReadRequest{Uri: uri}
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		return printAnswered(client.Answer("POST", route, nil, payload))
	})
}

func dottedShorthand(server string) (string, string, bool) {
	dot := strings.IndexByte(server, '.')
	if dot <= 0 || dot >= len(server)-1 {
		return "", "", false
	}
	return server[:dot], server[dot+1:], true
}

func parseCallTarget(server string, tool, arguments *string) (string, string, *string, string) {
	if arguments != nil {
		if tool == nil || strings.TrimSpace(*tool) == "" {
			return "", "", nil, "Specify <server> <tool> [json] or <server.tool> [json]"
		}
		return server, *tool, arguments, ""
	}
	if tool != nil && strings.TrimSpace(*tool) != "" {
		if name, called, ok := dottedShorthand(server); ok {
			if _, isJSON := parseJSONObject(strings.TrimSpace(*tool)); isJSON {
				return name, called, tool, ""
			}
		}
		return server, *tool, nil, ""
	}
	if name, called, ok := dottedShorthand(server); ok {
		return name, called, nil, ""
	}
	return "", "", nil, "Specify <server> <tool> [json] or <server.tool> [json]"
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
		return invalidInput(m, problem)
	}
	var arguments map[string]json.RawMessage
	if text != nil && strings.TrimSpace(*text) != "" {
		parsed, ok := parseJSONObject(*text)
		if !ok {
			return localUsage(m, "Error: tool arguments must be a JSON object")
		}
		arguments = parsed
	}
	if server == "" {
		return invalidInput(m, "Server name must not be empty")
	}
	route := "/api/mcp/server/" + sock.EncodeURIComponent(server) + "/tool/" + sock.EncodeURIComponent(tool) + "/call"
	payload := api.McpCallRequest{Arguments: arguments}
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		return printAnswered(client.Answer("POST", route, nil, payload))
	})
}

func mcpExec(m *Matches) int {
	code := m.Optional("code")
	if code != nil && strings.TrimSpace(*code) == "" {
		code = nil
	}
	codeFile := m.Optional("code_file")
	if code == nil && codeFile == nil {
		return invalidInput(m, "Provide JavaScript code or --code-file <file name>")
	}
	var bindings map[string]json.RawMessage
	if input, ok := m.Value("input"); ok && strings.TrimSpace(input) != "" {
		decoded, ok := parseJSONValue(input)
		if !ok {
			return invalidInput(m, "Invalid --input JSON value")
		}
		bindings = map[string]json.RawMessage{"input": decoded}
	}
	timeout, hasTimeout := m.Int("timeout_ms")
	if hasTimeout && (timeout < 1 || timeout > maxCodeModeTimeoutMs) {
		return invalidInput(m, fmt.Sprintf("--timeout-ms must be between 1 and %d", maxCodeModeTimeoutMs))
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
		return printAnswered(client.WithTimeout(httpTimeout).Answer("POST", api.EndpointExperimentalCodemodeExecute.Path, nil, payload))
	}
	if codeFile == nil {
		return runVibest(m, run)
	}
	caller, ok := callerOf(m)
	if !ok {
		return exitText(noCurrentDir)
	}
	if !caller.locateProject() {
		return 1
	}
	return runVibestWithHeaders(caller.apiHeaders(), !caller.isSession(), run)
}
