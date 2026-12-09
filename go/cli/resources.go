package cli

import "github.com/vibest-dev/vibest/go/sock"

func harnessLs(m *Matches) int {
	return executeGetJSONLine(buildQuery("/api/harness", queryParam{"machine", m.Optional("machine")}), harnessData)
}

func agentLs(m *Matches) int {
	machine := m.Optional("machine")
	if machine != nil {
		return executeGetJSONLine(buildQuery("/api/agent", queryParam{"machine", machine}), transformAgentList)
	}
	caller, ok := projectCaller()
	if !ok {
		return 1
	}
	return executeGetJSONLineAs(caller, "/api/agent", transformAgentList)
}

func harnessData(value any) (any, bool) {
	data, ok := member(value, "data").([]any)
	return data, ok
}

func transformAgentList(value any) (any, bool) {
	rawAgents, ok := member(value, "agents").([]any)
	if !ok {
		return nil, false
	}
	rawInvalid, ok := member(value, "invalid").([]any)
	if !ok {
		return nil, false
	}
	agents := make([]any, len(rawAgents))
	for i, item := range rawAgents {
		agent, ok := item.(*sock.Object)
		if !ok {
			return nil, false
		}
		agent.Remove("system")
		stripNullFields(agent, "harness", "provider", "model", "mcpServers", "warnings")
		agents[i] = agent
	}
	invalid := make([]any, len(rawInvalid))
	for i, item := range rawInvalid {
		entry, ok := item.(*sock.Object)
		if !ok {
			return nil, false
		}
		stripNullFields(entry, "id")
		invalid[i] = entry
	}
	return sock.NewObject().Set("agents", agents).Set("invalid", invalid), true
}
