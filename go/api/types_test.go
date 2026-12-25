package api

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

func TestTypesRoundTrip(t *testing.T) {
	cases := []struct {
		name   string
		target func() any
		input  string
		want   string
	}{
		{"PingResult", func() any { return new(PingResult) }, `{"protocol":22,"version":"0.0.2-dev","pid":1234,"instance":"inst_1","capabilities":{"z":true,"events":true,"mcp":false},"extra":1}`, `{"protocol":22,"version":"0.0.2-dev","pid":1234,"instance":"inst_1","capabilities":{"events":true,"mcp":false,"z":true}}`},
		{"PingResult", func() any { return new(PingResult) }, `{"protocol":1}`, ""},
		{"StoredEvent", func() any { return new(StoredEvent) }, `{"eventId":"evt_1","type":"project.added","createdAt":1700000000,"durable":{"aggregateId":"prj_1","seq":1,"version":1},"data":{"z":1,"a":[1.0,2.50,"x<>&"]}}`, `{"eventId":"evt_1","type":"project.added","createdAt":1700000000,"durable":{"aggregateId":"prj_1","seq":1,"version":1},"data":{"z":1,"a":[1.0,2.50,"x<>&"]}}`},
		{"StoredEvent", func() any { return new(StoredEvent) }, `{"eventId":"evt_1","type":"t","createdAt":1,"durable":{"aggregateId":"p","seq":1,"version":1},"data":null}`, `{"eventId":"evt_1","type":"t","createdAt":1,"durable":{"aggregateId":"p","seq":1,"version":1},"data":null}`},
		{"StoredEvent", func() any { return new(StoredEvent) }, `{"eventId":"evt_1","type":"t","createdAt":1,"durable":{"aggregateId":"p","seq":1,"version":1}}`, ""},
		{"StoredEvent", func() any { return new(StoredEvent) }, `{"eventId":"evt_1","type":"t","createdAt":1.5,"durable":{"aggregateId":"p","seq":1,"version":1},"data":1}`, ""},
		{"AutomationAction", func() any { return new(AutomationAction) }, `{"prompt":"check","type":"prompt"}`, `{"type":"prompt","prompt":"check"}`},
		{"AutomationAction", func() any { return new(AutomationAction) }, `{"type":"code","codeFile":"x","codeArgs":null}`, `{"type":"code","codeFile":"x"}`},
		{"AutomationAction", func() any { return new(AutomationAction) }, `{"type":"code","codeFile":"x","codeArgs":{"b":1,"a":2}}`, `{"type":"code","codeFile":"x","codeArgs":{"b":1,"a":2}}`},
		{"AutomationAction", func() any { return new(AutomationAction) }, `{"type":"nope"}`, ""},
		{"AutomationAction", func() any { return new(AutomationAction) }, `{"code":"x"}`, ""},
		{"McpStatus", func() any { return new(McpStatus) }, `{"type":"connected","extra":1}`, `{"type":"connected"}`},
		{"McpStatus", func() any { return new(McpStatus) }, `{"error":"boom","type":"failed"}`, `{"type":"failed","error":"boom"}`},
		{"EventSubscribeEvent", func() any { return new(EventSubscribeEvent) }, `{"type":"project.removed","eventId":"evt_1","createdAt":1,"environmentId":"00000000-0000-4000-8000-000000000001","data":{"projectId":"prj_1"}}`, `{"type":"project.removed","eventId":"evt_1","createdAt":1,"environmentId":"00000000-0000-4000-8000-000000000001","data":{"projectId":"prj_1"}}`},
		{"FormWhen", func() any { return new(FormWhen) }, `{"key":"k","op":"eq","value":3}`, `{"key":"k","op":"eq","value":3}`},
		{"FormWhen", func() any { return new(FormWhen) }, `{"key":"k","op":"eq","value":"s"}`, `{"key":"k","op":"eq","value":"s"}`},
		{"FormWhen", func() any { return new(FormWhen) }, `{"key":"k","op":"eq","value":true}`, `{"key":"k","op":"eq","value":true}`},
		{"FormWhen", func() any { return new(FormWhen) }, `{"key":"k","op":"bogus","value":true}`, ""},
		{"FormWhen", func() any { return new(FormWhen) }, `{"key":"k","op":"eq","value":null}`, ""},
		{"AttentionInfo", func() any { return new(AttentionInfo) }, `{"id":"a","projectId":"p","summary":"s","createdAt":5}`, ""},
		{"ServerStopRequest", func() any { return new(ServerStopRequest) }, `{"instance":"i"}`, `{"instance":"i"}`},
		{"ServerStopRequest", func() any { return new(ServerStopRequest) }, `{"instance":null}`, ""},
		{"ServerStopRequest", func() any { return new(ServerStopRequest) }, `[1]`, ""},
	}
	for _, c := range cases {
		target := c.target()
		err := Decode([]byte(c.input), target)
		if c.want == "" {
			if err == nil {
				t.Errorf("%s %s: decoded, want an error", c.name, c.input)
			}
			continue
		}
		if err != nil {
			t.Errorf("%s %s: %v", c.name, c.input, err)
			continue
		}
		if got := sock.JSON(target); got != c.want {
			t.Errorf("%s %s:\n got %s\nwant %s", c.name, c.input, got, c.want)
		}
	}
}

func TestCloneEventSelectsTheFirstCompleteVariant(t *testing.T) {
	var event ProjectCloneEvent
	if err := json.Unmarshal([]byte(`{"projectId":"p","directory":"/work"}`), &event); err != nil || event.ProjectId == nil || event.ProjectId.ProjectId != "p" || event.Progress != nil {
		t.Fatalf("%+v: %v", event, err)
	}
	if err := json.Unmarshal([]byte(`{"projectId":"p"}`), &event); err == nil {
		t.Fatal("accepted an incomplete clone result")
	}
}

func TestStoredEventFields(t *testing.T) {
	var event StoredEvent
	raw := `{"eventId":"evt_1","type":"project.added","createdAt":1700000000,"durable":{"aggregateId":"prj_1","seq":1,"version":1},"data":{"directory":"/tmp/repo"}}`
	if err := Decode([]byte(raw), &event); err != nil {
		t.Fatal(err)
	}
	if event.EventId != "evt_1" || event.Type != "project.added" || event.CreatedAt != 1700000000 || event.Durable.AggregateId != "prj_1" || event.Durable.Seq != 1 || event.Durable.Version != 1 {
		t.Fatalf("decoded %+v", event)
	}
	if sock.JSON(event) != raw {
		t.Fatalf("re-encoded %s", sock.JSON(event))
	}
}

func TestPingResultFields(t *testing.T) {
	var ping PingResult
	raw := `{"protocol":22,"version":"0.0.2-dev","pid":1234,"instance":"inst_1","capabilities":{"events":true,"mcp":true}}`
	if err := Decode([]byte(raw), &ping); err != nil {
		t.Fatal(err)
	}
	if *ping.Protocol != 22 || ping.Version != "0.0.2-dev" || *ping.Pid != 1234 || *ping.Instance != "inst_1" || !ping.Capabilities["events"] {
		t.Fatalf("decoded %+v", ping)
	}
}

func TestDiscriminatedUnionsBuildFromGo(t *testing.T) {
	target := AutomationTarget{Send: &AutomationTargetSendVariant{SessionId: "ses_1"}}
	if got := sock.JSON(target); got != `{"type":"send","sessionId":"ses_1"}` {
		t.Fatalf("got %s", got)
	}
	if got := sock.JSON(McpStatus{Connected: &McpStatusConnectedVariant{}}); got != `{"type":"connected"}` {
		t.Fatalf("got %s", got)
	}
	var event EventSubscribeEvent
	if err := Decode([]byte(`{"type":"project.removed","eventId":"evt_1","createdAt":1,"environmentId":"00000000-0000-4000-8000-000000000001","data":{"projectId":"prj_1"}}`), &event); err != nil || event.ProjectRemoved == nil || event.ProjectRemoved.EnvironmentID != "00000000-0000-4000-8000-000000000001" || event.ProjectRemoved.Data.ProjectId != "prj_1" {
		t.Fatalf("decoded %+v, %v", event, err)
	}
}

func TestRequiredListsEncodeEmptyNotNull(t *testing.T) {
	got := sock.JSON(AttentionResolveResponse{})
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(got), &fields); err != nil {
		t.Fatal(err)
	}
	if string(fields["data"]) != "[]" {
		t.Fatalf("got %s, want data to be []", got)
	}
}

func TestEndpointsMetadata(t *testing.T) {
	byID := map[string]Endpoint{}
	for _, endpoint := range AllEndpoints {
		byID[endpoint.ID] = endpoint
	}
	cases := []struct {
		id     string
		method string
		path   string
		sse    bool
	}{
		{"server.ping", "GET", "/api/server/ping", false},
		{"event.subscribe", "GET", "/api/event", true},
		{"experimental.session.log", "GET", "/api/experimental/session/{sessionId}/log", false},
		{"project.clone", "POST", "/api/project/clone", true},
	}
	for _, c := range cases {
		got := byID[c.id]
		if got.Method != c.method || got.Path != c.path || got.SSE != c.sse {
			t.Errorf("%s: %+v", c.id, got)
		}
	}
	if EndpointServerPing != byID["server.ping"] || EndpointEventSubscribe != byID["event.subscribe"] {
		t.Fatal("named endpoints differ from AllEndpoints")
	}
}

func TestPublicDurableFactsLeaveOutRoutingAndTarget(t *testing.T) {
	decode := func(raw string) EventSubscribeEvent {
		t.Helper()
		var event EventSubscribeEvent
		if err := Decode([]byte(raw), &event); err != nil {
			t.Fatal(err)
		}
		return event
	}
	created := decode(`{"type":"session.created","eventId":"evt_1","createdAt":1,"environmentId":"00000000-0000-4000-8000-000000000001","durable":{"aggregateId":"ses_1","seq":1,"version":3},"data":{"sessionId":"ses_1","projectId":"prj_1","agent":"general","title":"t","directory":"/w","harness":"pi","routing":{"decisions":{"harness":"p"},"trace":[]}}}`)
	if created.SessionCreated == nil || created.SessionCreated.Data.SessionId != "ses_1" || strings.Contains(sock.JSON(created), "routing") {
		t.Fatalf("created %s", sock.JSON(created))
	}
	handoff := decode(`{"type":"session.handoff.done","eventId":"evt_2","createdAt":1,"environmentId":"00000000-0000-4000-8000-000000000001","durable":{"aggregateId":"ses_1","seq":2,"version":3},"data":{"sessionId":"ses_1","harness":"pi","actor":{"type":"user"},"routing":{"decisions":{},"trace":[]}}}`)
	if handoff.SessionHandoffDone == nil || handoff.SessionHandoffDone.Data.Harness != "pi" || strings.Contains(sock.JSON(handoff), "routing") {
		t.Fatalf("handoff %s", sock.JSON(handoff))
	}
	added := decode(`{"type":"environment.added","eventId":"evt_3","createdAt":1,"environmentId":"00000000-0000-4000-8000-000000000001","durable":{"aggregateId":"00000000-0000-4000-8000-000000000002","seq":1,"version":3},"data":{"name":"mc","environmentId":"00000000-0000-4000-8000-000000000002","target":{"type":"ssh","destination":"mc"}}}`)
	if added.EnvironmentAdded == nil || added.EnvironmentAdded.Data.Name != "mc" || added.EnvironmentAdded.Data.EnvironmentID != "00000000-0000-4000-8000-000000000002" || strings.Contains(sock.JSON(added), "target") {
		t.Fatalf("added %s", sock.JSON(added))
	}
}
