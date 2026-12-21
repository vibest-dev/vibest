package api

import (
	"bufio"
	"encoding/json"
	"os"
	"testing"
)

func TestDecodeErrorsMatchSerdeJSON(t *testing.T) {
	targets := map[string]func() any{
		"ServerPingResponse":               func() any { return new(ServerPingResponse) },
		"EnvironmentAddResponse":           func() any { return new(EnvironmentAddResponse) },
		"ProjectAddResponse":               func() any { return new(ProjectAddResponse) },
		"ExperimentalHarnessSetupResponse": func() any { return new(ExperimentalHarnessSetupResponse) },
		"SessionAttachResponse":            func() any { return new(SessionAttachResponse) },
		"AutomationAction":                 func() any { return new(AutomationAction) },
		"AutomationTarget":                 func() any { return new(AutomationTarget) },
		"AutomationOutcome":                func() any { return new(AutomationOutcome) },
		"McpStatus":                        func() any { return new(McpStatus) },
		"FormWhen":                         func() any { return new(FormWhen) },
		"FormWhenValue":                    func() any { return new(FormWhenValue) },
		"FormWhenValueString2":             func() any { return new(FormWhenValueString2) },
		"StoredEvent":                      func() any { return new(StoredEvent) },
		"EventSubscribeEvent":              func() any { return new(EventSubscribeEvent) },
		"GenerateNative":                   func() any { return new(GenerateNative) },
		"HarnessListing":                   func() any { return new(HarnessListing) },
		"HarnessInfo":                      func() any { return new(HarnessInfo) },
		"AttentionInfo":                    func() any { return new(AttentionInfo) },
		"ServerStopRequest":                func() any { return new(ServerStopRequest) },
		"Value":                            func() any { return new(any) },
	}
	file, err := os.Open("testdata/serde_cases.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	scanner.Buffer(nil, 1<<20)
	cases := 0
	for scanner.Scan() {
		cases++
		var c struct {
			Type  string `json:"type"`
			Input string `json:"input"`
			Want  string `json:"want"`
		}
		if err := json.Unmarshal(scanner.Bytes(), &c); err != nil {
			t.Fatal(err)
		}
		got := "OK"
		if err := decodeInto([]byte(c.Input), targets[c.Type]()); err != nil {
			got = "ERR " + err.Error()
		}
		if got != c.Want {
			t.Errorf("%s %q:\n got %s\nwant %s", c.Type, c.Input, got, c.Want)
		}
	}
	if err := scanner.Err(); err != nil || cases == 0 {
		t.Fatalf("read %d cases: %v", cases, err)
	}
}
