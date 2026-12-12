package cli

import (
	"strings"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func modelsOf(client *api.Client, harness string, provider *string) (api.HarnessModelsResponse, error) {
	path := strings.ReplaceAll(api.EndpointHarnessModels.Path, "{harness}", sock.EncodeURIComponent(harness))
	var listed api.HarnessModelsResponse
	err := client.GetJSONQuery(path, api.HarnessModelsQuery{Provider: provider}, &listed)
	return listed, err
}

func harnessModels(m *Matches) int {
	caller, ok := callerFromEnv()
	if !ok {
		return exitText(noCurrentDir)
	}
	client, _, err := connectAPI(caller)
	if err != nil {
		return dispatchConnectError(err)
	}
	harness, _ := m.Value("harness")
	path := strings.ReplaceAll(api.EndpointHarnessModels.Path, "{harness}", sock.EncodeURIComponent(harness))
	data, err := client.Answer("GET", path, api.QueryPairs(api.HarnessModelsQuery{Provider: m.Optional("provider")}), nil)
	if err != nil {
		return dispatchAPIError(err)
	}
	if _, err := printAnswer(data); err != nil {
		return exitWith(err)
	}
	return 0
}
