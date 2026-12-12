package cli

import "github.com/vibest-dev/vibest/go/sock"

func harnessLs(m *Matches) int {
	return executeGetJSONLineOn(m.Optional("machine"), "/api/harness", expectPage)
}

func agentLs(m *Matches) int {
	return executeGetJSONLineOn(m.Optional("machine"), "/api/agent", expectPage)
}

func listPage(items []any) *sock.Object {
	if items == nil {
		items = []any{}
	}
	return sock.NewObject().Set("data", items).Set("cursor", sock.NewObject())
}
