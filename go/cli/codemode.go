package cli

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/vibest-dev/vibest/go/api"
)

func codemodeCommand() *Command {
	return &Command{
		Name:      "codemode",
		About:     "Run JavaScript over MCP tools in the CodeMode sandbox",
		LongAbout: "The confined Psychoscript CodeMode sandbox, with the configured MCP servers' tools mounted",
		Subcommands: []*Command{
			{
				Name:      "execute",
				Operation: api.EndpointCodemodeExecute.ID,
				About:     "Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools, and print the execution's result",
				Args: []*Arg{
					{ID: "code", Help: "JavaScript async body to execute", ValueName: "code"},
					{ID: "file", Long: "file", Help: "Read the code from this file instead", ValueName: "FILE"},
					{ID: "servers", Long: "servers", Help: "Mount only this MCP server. Repeat for each", ValueName: "SERVER", Action: Append},
					{ID: "bindings", Long: "bindings", Help: "A JSON object of globals for the code, for example {\"input\": 1}", ValueName: "JSON"},
					{ID: "state", Long: "state", Help: "A JSON object of state the code starts with", ValueName: "JSON"},
					{ID: "limits", Long: "limits", Help: "A JSON object of limits: timeoutMs, maxToolCalls, maxLogBytes", ValueName: "JSON"},
				},
				Run: codemodeExecute,
			},
		},
	}
}

func invalidInput(message string) int {
	WriteStderrLine("InvalidInput: " + message)
	return 1
}

func jsonObjectFlag(m *Matches, id string) (map[string]json.RawMessage, bool) {
	text, ok := m.Value(id)
	if !ok {
		return nil, true
	}
	return parseJSONObject(text)
}

func codemodeExecute(m *Matches) int {
	code := m.Optional("code")
	if file, ok := m.Value("file"); ok {
		resolved, ok := resolveFromCwd(file)
		if !ok {
			WriteStderrLine(noCurrentDir)
			return 1
		}
		content, err := readSourceFile(resolved)
		if err != nil {
			return invalidInput("Failed to read " + file + ": " + err.Error())
		}
		code = &content
	}
	if code == nil || strings.TrimSpace(*code) == "" {
		return invalidInput("Provide JavaScript code or --file <script.js>")
	}
	payload := api.CodeModeExecuteRequest{Code: *code, Servers: m.Values("servers")}
	for _, field := range []struct {
		id     string
		target *map[string]json.RawMessage
	}{{"bindings", &payload.Bindings}, {"state", &payload.State}} {
		object, ok := jsonObjectFlag(m, field.id)
		if !ok {
			return invalidInput("--" + field.id + " must be a JSON object")
		}
		*field.target = object
	}
	httpTimeout := api.DefaultTimeout
	if text, ok := m.Value("limits"); ok {
		var limits api.CodeModeExecutionLimits
		if _, isObject := parseJSONObject(text); !isObject || json.Unmarshal([]byte(text), &limits) != nil {
			return invalidInput("--limits must be a JSON object of timeoutMs, maxToolCalls and maxLogBytes")
		}
		payload.Limits = &limits
		if limits.TimeoutMs != nil {
			httpTimeout = max(httpTimeout, time.Duration(*limits.TimeoutMs+30_000)*time.Millisecond)
		}
	}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.WithTimeout(httpTimeout).PostJSON(api.EndpointCodemodeExecute.Path, payload, &raw); err != nil {
			return 1, err
		}
		return printJSON(raw)
	})
}
