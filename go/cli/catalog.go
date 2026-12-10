package cli

import (
	"strings"
	"sync"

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
		WriteStderrLine(noCurrentDir)
		return 1
	}
	client, _, err := connectAPI(caller)
	if err != nil {
		return dispatchConnectError(err)
	}
	provider := m.Optional("provider")
	if target, ok := m.Value("harness"); ok {
		listed, err := modelsOf(client, target, provider)
		if err != nil {
			return dispatchAPIError(err)
		}
		return writeSerializedJSON(listed.Data)
	}
	var rows api.HarnessListResponse
	if err := client.GetJSON(api.EndpointHarnessList.Path, &rows); err != nil {
		return dispatchAPIError(err)
	}
	var listed []any
	var wg sync.WaitGroup
	for _, row := range rows.Data {
		if row.Status.Available == nil {
			continue
		}
		entry := sock.NewObject().Set("harness", row.HarnessId)
		listed = append(listed, entry)
		wg.Go(func() {
			models, err := modelsOf(client, row.HarnessId, provider)
			if err != nil {
				entry.Set("error", err.Error())
				return
			}
			entry.Set("data", models.Data)
		})
	}
	wg.Wait()
	if listed == nil {
		listed = []any{}
	}
	return writeSerializedJSON(listed)
}
