package cli

import (
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func TestMachineAddedAndNoteLinesMatchTypeScript(t *testing.T) {
	added := api.MachineAddResponse{Name: "mini", Id: "123456789abcdef0", Vibestd: "0.2.0", Version: "0.2.0", Notes: []api.MachineAddResponseNotesItem{
		{Message: "using ssh config"},
		{Plugin: new("vibest.hc"), Message: "hc outdated", Fix: new("upgrade hc")},
	}}
	for got, want := range map[string]string{
		machineAddedLine(added):         "added mini: vibestd 0.2.0 (12345678), vibest 0.2.0; connected",
		machineNoteLine(added.Notes[0]): "note: using ssh config",
		machineNoteLine(added.Notes[1]): "note (vibest.hc): hc outdated; fix: upgrade hc",
	} {
		if got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}

func TestMachineInfoAndRemoveNotesStripOptionalNulls(t *testing.T) {
	raw, _ := sock.ParseJSON([]byte(`{"name":"mini","target":"u@h","id":"m1","state":"connected","since":1,"reason":null,"connectedAt":2,"vibestd":null,"version":"0.1","kind":null,"runtimes":[{"kind":"hc","status":"online","reason":null,"here":{"visible":true,"as":null,"note":"ok"}}],"runtimesAt":null,"notes":[{"plugin":null,"message":"m","fix":null,"at":3}]}`))
	machine, ok := transformMachineInfo(raw)
	if want := `{"name":"mini","target":"u@h","id":"m1","state":"connected","since":1,"connectedAt":2,"version":"0.1","runtimes":[{"kind":"hc","status":"online","here":{"visible":true,"note":"ok"}}],"notes":[{"message":"m","at":3}]}`; !ok || sock.JSON(machine) != want {
		t.Fatalf("got %s", sock.JSON(machine))
	}
	removed, _ := sock.ParseJSON([]byte(`{"notes":[{"plugin":null,"message":"stopped","fix":"none"}]}`))
	formatted, ok := formatRemoveResponse("mini", removed)
	if want := `{"removed":"mini","notes":[{"message":"stopped","fix":"none"}]}`; !ok || sock.JSON(formatted) != want {
		t.Fatalf("got %s", sock.JSON(formatted))
	}
}

func TestMachineLsEnrichesLoadConcurrentlyAndHandlesNoLoadAndRemove(t *testing.T) {
	h := newHarness(t, false)
	for args, command := range map[string]string{"ls": "machine ls", "rm mini": "machine remove"} {
		out := h.run(t, append([]string{"machine"}, strings.Fields(args)...), "VIBEST_SESSION_ID=ses_agent1")
		if out.Code != 1 || !strings.HasPrefix(out.Stderr, "Forbidden: an agent may not run vibest "+command+";") {
			t.Fatalf("%s: %+v", args, out)
		}
	}

	machines := `[{"name":"mini","target":"u@mini","id":"m1","state":"connected","since":1,"reason":null,"connectedAt":2,"vibestd":null,"version":null,"kind":null,"runtimes":null,"runtimesAt":null,"notes":null},{"name":"studio","target":"u@studio","id":"m2","state":"unreachable","since":3,"reason":"offline","connectedAt":0}]`
	noLoad, requests := h.mockScript(t, []string{"machine", "ls"}, ok200(pingWith("0.0.1", `"events":true,"load":false`)), ok200(machines))
	configWant(t, noLoad, 0, `[{"name":"mini","target":"u@mini","id":"m1","state":"connected","since":1,"connectedAt":2,"loadError":"this vibestd cannot read machine load; run vibest server restart"},{"name":"studio","target":"u@studio","id":"m2","state":"unreachable","since":3,"reason":"offline","connectedAt":0,"loadError":"this vibestd cannot read machine load; run vibest server restart"}]`+"\n", "")
	if len(requests) != 2 {
		t.Fatalf("requests %+v", requests)
	}

	done := configServe(t, h.sock, 4, func(request testkit.Request) (string, string, string) {
		switch request.Route {
		case "/api/daemon/ping":
			return "200 OK", "application/json", pingWith("0.0.1", `"events":true,"load":true`)
		case "/api/machine":
			return "200 OK", "application/json", machines
		case "/api/machine/load?machine=mini":
			return "200 OK", "application/json", `{"sampledAt":9,"cpu":{"count":8,"utilization":0.25},"memory":{"total":16,"available":8},"executions":{"working":1}}`
		case "/api/machine/load?machine=studio":
			return "503 Service Unavailable", "application/json", `{"_tag":"MachineUnavailable","machine":"studio","message":"studio is offline"}`
		}
		t.Errorf("unexpected route %q", request.Route)
		return "404 Not Found", "application/json", "{}"
	})
	loaded := h.run(t, []string{"machine", "ls"})
	seen := map[string]int{}
	for _, request := range <-done {
		seen[request.Route]++
	}
	if seen["/api/machine/load?machine=mini"] != 1 || seen["/api/machine/load?machine=studio"] != 1 {
		t.Fatalf("seen %v", seen)
	}
	configWant(t, loaded, 0, `[{"name":"mini","target":"u@mini","id":"m1","state":"connected","since":1,"connectedAt":2,"load":{"sampledAt":9,"cpu":{"count":8,"utilization":0.25},"memory":{"total":16,"available":8},"executions":{"working":1}}},{"name":"studio","target":"u@studio","id":"m2","state":"unreachable","since":3,"reason":"offline","connectedAt":0,"loadError":"studio is offline"}]`+"\n", "")

	removed, req := h.mockOne(t, []string{"machine", "rm", "mini"}, "200 OK", `{"notes":[{"plugin":null,"message":"disconnected","fix":null}]}`)
	configWant(t, removed, 0, `{"removed":"mini","notes":[{"message":"disconnected"}]}`+"\n", "")
	if req.Method != "DELETE" || req.Route != "/api/machine/mini" {
		t.Fatalf("remove request %+v", req)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestMachineAddPrintsTheMachineAndItsNotes(t *testing.T) {
	h := newHarness(t, false)
	forbidden := h.run(t, []string{"machine", "add", "mini", "user@host"}, "VIBEST_SESSION_ID=ses_agent1")
	if forbidden.Code != 1 || !strings.HasPrefix(forbidden.Stderr, "Forbidden: an agent may not run vibest machine add;") {
		t.Fatalf("%+v", forbidden)
	}
	out, req := h.configCall(t, []string{"machine", "add", "mini", "user@host"}, "200 OK",
		`{"name":"mini","id":"abcdef1234567890","vibestd":"0.2.0","version":"0.2.0","notes":[{"plugin":null,"message":"ok","fix":null},{"plugin":"vibest.hc","message":"warn","fix":"run hc"}]}`)
	configWant(t, out, 0, "added mini: vibestd 0.2.0 (abcdef12), vibest 0.2.0; connected\nnote: ok\nnote (vibest.hc): warn; fix: run hc\n", "")
	if req.Method != "POST" || req.Route != "/api/machine" || req.Body != `{"name":"mini","target":"user@host"}` {
		t.Fatalf("add request %+v", req)
	}
	already, _ := h.configCall(t, []string{"machine", "add", "mini2", "user@host"}, "409 Conflict", `{"_tag":"AlreadyAdded","machine":"mini","id":"abcdef1234567890"}`)
	configWant(t, already, 1, "", "AlreadyAdded: this is the vibestd already added as mini (abcdef12); use that name\n")
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}
