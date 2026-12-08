package cli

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

func mcpLs(m *Matches) int {
	return notPorted(m)
}

func mcpAdd(m *Matches) int {
	return notPorted(m)
}

func mcpRemove(m *Matches) int {
	return notPorted(m)
}

func mcpSearch(m *Matches) int {
	return notPorted(m)
}

func mcpRead(m *Matches) int {
	return notPorted(m)
}

func mcpCall(m *Matches) int {
	return notPorted(m)
}

func mcpExec(m *Matches) int {
	return notPorted(m)
}
