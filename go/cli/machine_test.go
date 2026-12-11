package cli

import (
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
)

func TestMachineAddedAndNoteLinesMatchTypeScript(t *testing.T) {
	added := api.MachineAddResponse{Machine: api.MachineInfo{Name: "mini", MachineId: "123456789abcdef0", Version: new("0.2.0")}, Notes: []api.MachineAddedNotesItem{
		{Message: "using ssh config"},
		{Plugin: new("vibest.hc"), Message: "hc outdated", Fix: new("upgrade hc")},
	}}
	for got, want := range map[string]string{
		machineAddedLine(added):         "added mini (12345678), vibest 0.2.0; connected",
		machineNoteLine(added.Notes[0]): "note: using ssh config",
		machineNoteLine(added.Notes[1]): "note (vibest.hc): hc outdated; fix: upgrade hc",
	} {
		if got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}

func TestMachineLsAndRemovePrintTheBody(t *testing.T) {
	h := newHarness(t, false)
	for args, command := range map[string]string{"ls": "machine ls", "rm mini": "machine remove"} {
		out := h.run(t, append([]string{"machine"}, strings.Fields(args)...), "VIBEST_SESSION_ID=ses_agent1")
		if out.Code != 1 || !strings.HasPrefix(out.Stderr, "Forbidden: an agent may not run vibest "+command+".") {
			t.Fatalf("%s: %+v", args, out)
		}
	}

	machines := `{"data":[{"name":"mini","target":{"type":"ssh","destination":"u@mini"},"machineId":"m1","status":"connected","version":"0.1","runtimes":[{"runtime":"hc","status":"online"}],"here":[{"runtime":"hc","visible":true,"as":"mini"}],"notes":[]}],"cursor":{}}`
	done := configServe(t, h.sock, 2, func(request testkit.Request) (string, string, string) {
		switch request.Route {
		case "/api/server/ping":
			return "200 OK", "application/json", pingWith("0.0.1", `"events":true`)
		case "/api/machine":
			return "200 OK", "application/json", machines
		}
		t.Errorf("unexpected route %q", request.Route)
		return "404 Not Found", "application/json", "{}"
	})
	listed := h.run(t, []string{"machine", "ls"})
	<-done
	configWant(t, listed, 0, machines+"\n", "")

	removed, req := h.mockOne(t, []string{"machine", "rm", "mini"}, "200 OK", `{"machine":"mini","notes":[{"message":"disconnected"}]}`)
	configWant(t, removed, 0, `{"machine":"mini","notes":[{"message":"disconnected"}]}`+"\n", "")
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
	if forbidden.Code != 1 || !strings.HasPrefix(forbidden.Stderr, "Forbidden: an agent may not run vibest machine add.") {
		t.Fatalf("%+v", forbidden)
	}
	out, req := h.configCall(t, []string{"machine", "add", "mini", "user@host"}, "200 OK",
		`{"machine":{"name":"mini","machineId":"abcdef1234567890","target":{"type":"ssh","destination":"user@host"},"status":"connected","version":"0.2.0"},"notes":[{"plugin":null,"message":"ok","fix":null},{"plugin":"vibest.hc","message":"warn","fix":"run hc"}]}`)
	configWant(t, out, 0, "added mini (abcdef12), vibest 0.2.0; connected\nnote: ok\nnote (vibest.hc): warn; fix: run hc\n", "")
	if req.Method != "POST" || req.Route != "/api/machine" || req.Body != `{"name":"mini","target":{"type":"ssh","destination":"user@host"}}` {
		t.Fatalf("add request %+v", req)
	}
	status, body, want := contractError(t, "MachineAlreadyAdded")
	already, _ := h.configCall(t, []string{"machine", "add", "mini2", "user@host"}, status, body)
	configWant(t, already, 1, "", want)
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestControlPathIsTheOneVibestdUses(t *testing.T) {
	t.Setenv("VIBEST_HOME", "/home/.vibest")
	if got := controlPath("root@h:2222"); got != "/home/.vibest/ssh-635ef4b2315d" {
		t.Fatalf("got %s", got)
	}
}
