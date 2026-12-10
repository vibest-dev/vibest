package cli

import "github.com/vibest-dev/vibest/go/sock"

func harnessLs(m *Matches) int {
	return executeGetJSONLineOn(m.Optional("machine"), "/api/harness", harnessData)
}

func agentLs(m *Matches) int {
	return executeGetJSONLineOn(m.Optional("machine"), "/api/agent", transformAgentList)
}

func harnessData(value any) (any, bool) {
	data, ok := member(value, "data").([]any)
	return data, ok
}

func transformAgentList(value any) (any, bool) {
	rawAgents, ok := member(value, "data").([]any)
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
		stripNullFields(entry, "agentId")
		invalid[i] = entry
	}
	return sock.NewObject().Set("agents", agents).Set("invalid", invalid), true
}
