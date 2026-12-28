package cli

import (
	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func harnessLs(m *Matches) int {
	data, err := answerOn(m, "GET", api.EndpointHarnessList.Path, nil)
	var rows api.HarnessListResponse
	if err == nil && api.Decode(data, &rows) == nil {
		if id := firstThatCannotStart(rows.Data); id != "" {
			if _, err = answerOn(m, "GET", harnessGetPath(id), nil); err == nil {
				data, err = answerOn(m, "GET", api.EndpointHarnessList.Path, nil)
			}
		}
	}
	if err == nil {
		_, err = printAnswer(data)
	}
	if err != nil {
		return exitWith(err)
	}
	return 0
}

func agentLs(m *Matches) int {
	return executeAnswer(m, "GET", "/api/agent", nil)
}

func listPage(items []any) *sock.Object {
	if items == nil {
		items = []any{}
	}
	return sock.NewObject().Set("data", items).Set("cursor", sock.NewObject())
}
