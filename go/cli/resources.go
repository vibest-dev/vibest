package cli

import "github.com/vibest-dev/vibest/go/sock"

func harnessLs(m *Matches) int {
	return executeAnswerOn(m, m.Optional("machine"), "GET", "/api/harness", nil)
}

func agentLs(m *Matches) int {
	return executeAnswerOn(m, m.Optional("machine"), "GET", "/api/agent", nil)
}

func listPage(items []any) *sock.Object {
	if items == nil {
		items = []any{}
	}
	return sock.NewObject().Set("data", items).Set("cursor", sock.NewObject())
}
