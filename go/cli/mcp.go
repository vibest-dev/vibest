package cli

import (
	"encoding/json"
	"errors"
	"os"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func mcpCommand() *Command {
	return &Command{
		Name:      "mcp",
		About:     "MCP servers, tools, resources and events",
		LongAbout: "Manage MCP servers, tools, SEP-2640 skills, SEP-3415 events, and resources",
		Subcommands: []*Command{
			{
				Name:      "add",
				Operation: api.EndpointMcpAdd.ID,
				About:     "Add or update a local or remote MCP server in ~/.vibest/mcp.json",
				Args: []*Arg{
					{ID: "server", Help: "Server name", ValueName: "server", Required: true},
					{ID: "command", Help: "Local MCP server command and arguments after -- (for example: vibest mcp add fs -- npx -y @modelcontextprotocol/server-filesystem /dir)", ValueName: "command", Action: Append, Min: 1, Max: Unbounded, Last: true},
					{ID: "url", Long: "url", Help: "Remote MCP server URL", ValueName: "URL"},
					{ID: "cwd", Long: "cwd", Help: "Working directory for a local MCP server", ValueName: "CWD"},
					{ID: "exposure", Long: "exposure", Help: "Tool exposure mode: skill, router, or direct (default skill)", ValueName: "EXPOSURE", Choices: []string{"skill", "router", "direct"}},
					{ID: "bearer_token", Long: "bearer-token", Help: "Bearer token or !command for a remote MCP server", ValueName: "BEARER_TOKEN"},
					{ID: "idle_timeout_ms", Long: "idle-timeout-ms", Help: "Idle timeout in milliseconds before scale-to-zero eviction", ValueName: "integer", Validate: integerValue},
				},
				Run: mcpAdd,
			},
		},
	}
}

func mcpConfigError(message string) int {
	WriteStderrLine("McpConfigError: " + message)
	return 1
}

func mcpAddPayload(server mcpAddOptions) (api.McpServerConfig, string) {
	if server.url != nil && len(server.command) > 0 {
		return api.McpServerConfig{}, "Provide either --url or a local command, not both"
	}
	var idle *api.Float
	if server.idleTimeoutMs != nil {
		idle = new(api.Float(*server.idleTimeoutMs))
	}
	if server.url != nil {
		return api.McpServerConfig{Remote: &api.McpServerConfigRemote{Url: *server.url, BearerToken: server.bearerToken, Exposure: server.exposure, IdleTimeoutMs: idle}}, ""
	}
	if len(server.command) == 0 {
		return api.McpServerConfig{}, "Provide either --url or a local command (-- <cmd> <args...>)"
	}
	return api.McpServerConfig{Local: &api.McpServerConfigLocal{Command: server.command, Cwd: server.cwd, Exposure: server.exposure, IdleTimeoutMs: idle}}, ""
}

type mcpAddOptions struct {
	command       []string
	url           *string
	cwd           *string
	exposure      *api.McpExposureMode
	bearerToken   *string
	idleTimeoutMs *int64
}

func mcpAdd(m *Matches) int {
	server, _ := m.Value("server")
	options := mcpAddOptions{command: m.Values("command"), url: m.Optional("url"), cwd: m.Optional("cwd"), bearerToken: m.Optional("bearer_token")}
	if exposure, ok := m.Value("exposure"); ok {
		options.exposure = new(api.McpExposureMode(exposure))
	}
	if idle, ok := m.Int("idle_timeout_ms"); ok {
		options.idleTimeoutMs = &idle
	}
	payload, problem := mcpAddPayload(options)
	if problem != "" {
		return mcpConfigError(problem)
	}
	if server == "" || options.url != nil && *options.url == "" {
		return mcpConfigError("Server name and URL must not be empty")
	}
	route := "/api/mcp/server/" + sock.EncodeURIComponent(server)
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.PutJSON(route, payload, &raw); err != nil {
			return 1, err
		}
		return printJSON(raw)
	})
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
