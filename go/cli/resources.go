package cli

import "github.com/vibest-dev/vibest/go/sock"

func harnessLs(m *Matches) int {
	return executeGetJSONLineOn(m, m.Optional("machine"), "/api/harness", expectPage)
}

func agentLs(m *Matches) int {
	return executeGetJSONLineOn(m, m.Optional("machine"), "/api/agent", transformAgentList)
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
	for _, item := range rawAgents {
		agent, ok := item.(*sock.Object)
		if !ok {
			return nil, false
		}
		agent.Remove("system")
		stripNullFields(agent, "harness", "provider", "model", "mcpServers", "warnings")
	}
	for _, item := range rawInvalid {
		entry, ok := item.(*sock.Object)
		if !ok {
			return nil, false
		}
		stripNullFields(entry, "agentId")
	}
	return value, true
}

func listPage(items []any) *sock.Object {
	if items == nil {
		items = []any{}
	}
	return sock.NewObject().Set("data", items).Set("cursor", sock.NewObject())
}
