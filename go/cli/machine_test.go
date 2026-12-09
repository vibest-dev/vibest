package cli

import (
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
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

func TestMachineListLoadAndRemovePrintTheResponseUnchanged(t *testing.T) {
	h := newHarness(t, false)
	page := `{"data":[{"name":"mini","target":"u@mini","id":"m1","state":"connected","since":1,"why":null,"connectedAt":2}],"cursor":{}}`
	listed, req := h.mockOne(t, []string{"machine", "list"}, "200 OK", page)
	configWant(t, listed, 0, page+"\n", "")
	if req.Method != "GET" || req.Route != "/api/machine" {
		t.Fatalf("list request %+v", req)
	}
	load := `{"sampledAt":9,"cpu":{"count":8,"utilization":0.25},"memory":{"total":16,"available":8},"executions":{"working":1}}`
	loaded, req := h.mockOne(t, []string{"machine", "load", "--machine", "mini"}, "200 OK", load)
	configWant(t, loaded, 0, load+"\n", "")
	if req.Route != "/api/machine/load?machine=mini" {
		t.Fatalf("load request %+v", req)
	}
	notes := `{"notes":[{"plugin":null,"message":"disconnected","fix":null}]}`
	removed, req := h.mockOne(t, []string{"machine", "remove", "mini"}, "200 OK", notes)
	configWant(t, removed, 0, notes+"\n", "")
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

func TestControlPathIsTheOneVibestdUses(t *testing.T) {
	t.Setenv("VIBEST_HOME", "/home/.vibest")
	if got := controlPath("root@h:2222"); got != "/home/.vibest/ssh-635ef4b2315d" {
		t.Fatalf("got %s", got)
	}
}
