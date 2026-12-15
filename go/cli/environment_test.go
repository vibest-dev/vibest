package cli

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func TestEnvironmentLsAndRemovePrintTheBody(t *testing.T) {
	h := newHarness(t, false)
	environments := `{"data":[{"name":"mini","target":{"type":"ssh","destination":"u@mini"},"environmentId":"` + peerEnvironmentID + `","status":"connected","version":"0.1","runtimes":[{"runtime":"hc","status":"online"}],"here":[{"runtime":"hc","visible":true,"as":"mini"}],"notes":[]}],"cursor":{},"environmentId":"` + localEnvironmentID + `"}`
	done := configServe(t, h.sock, 2, func(request testkit.Request) (string, string, string) {
		switch request.Route {
		case "/api/server/ping":
			return "200 OK", "application/json", pingWith("0.0.1", `"events":true`)
		case "/api/environment":
			return "200 OK", "application/json", environments
		}
		t.Errorf("unexpected route %q", request.Route)
		return "404 Not Found", "application/json", "{}"
	})
	listed := h.run(t, []string{"environment", "ls"})
	<-done
	configWant(t, listed, 0, environments+"\n", "")

	removed, req := h.mockOne(t, []string{"environment", "rm", peerEnvironmentID}, "200 OK", `{"environmentId":"`+peerEnvironmentID+`","name":"mini","notes":[{"message":"disconnected"}]}`)
	configWant(t, removed, 0, `{"environmentId":"`+peerEnvironmentID+`","name":"mini","notes":[{"message":"disconnected"}]}`+"\n", "")
	if req.Method != "DELETE" || req.Route != "/api/environment/"+peerEnvironmentID {
		t.Fatalf("remove request %+v", req)
	}
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestEnvironmentAddPrintsTheEnvironmentAndItsNotes(t *testing.T) {
	h := newHarness(t, false)
	out, req := h.configCall(t, []string{"environment", "add", "mini", "user@host"}, "200 OK",
		`{"environment":{"name":"mini","environmentId":"`+peerEnvironmentID+`","target":{"type":"ssh","destination":"user@host"},"status":"connected","version":"0.2.0","runtimes":[{"runtime":"hc","status":"online"}]},"notes":[{"plugin":null,"message":"ok","fix":null},{"plugin":"vibest.hc","message":"warn","fix":"run hc"}]}`)
	configWant(t, out, 0, `{"environment":{"name":"mini","environmentId":"`+peerEnvironmentID+`","target":{"type":"ssh","destination":"user@host"},"status":"connected","version":"0.2.0","runtimes":[{"runtime":"hc","status":"online"}]},"notes":[{"plugin":null,"message":"ok","fix":null},{"plugin":"vibest.hc","message":"warn","fix":"run hc"}]}`+"\n", "")
	if req.Method != "POST" || req.Route != "/api/environment" || req.Body != `{"name":"mini","target":{"type":"ssh","destination":"user@host"}}` {
		t.Fatalf("add request %+v", req)
	}
	t.Setenv("PATH", h.dir)
	status, body, want := contractError(t, "EnvironmentAlreadyAdded")
	already, _ := h.configCall(t, []string{"environment", "add", "mini2", "user@host"}, status, body)
	configWant(t, already, 1, "", want)
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestEnvironmentLoginFindsTheSavedTargetByUUIDAndReconnectsLocally(t *testing.T) {
	h := newHarness(t, false)
	t.Setenv("PATH", h.dir)
	testkit.WriteExecutable(t, filepath.Join(h.dir, "ssh"), `#!/bin/sh
case "$*" in *' -- user@host exit') exit 0;; *) exit 1;; esac
`)
	peer := `{"name":"mini","environmentId":"` + peerEnvironmentID + `","target":{"type":"ssh","destination":"user@host"},"status":"connected"}`
	page := `{"environmentId":"` + localEnvironmentID + `","data":[` + peer + `],"cursor":{}}`
	out, reqs := h.mockScript(t, []string{"environment", "login", peerEnvironmentID}, ok200(fullPing()), ok200(page), ok200(peer))
	if out.Code != 0 || len(reqs) != 3 || reqs[1].Route != "/api/environment" || reqs[2].Method != "POST" || reqs[2].Route != "/api/environment/"+peerEnvironmentID+"/connect" || reqs[2].Headers[sock.HeaderEnvironmentID] != "" {
		t.Fatalf("%+v %+v", out, reqs)
	}
}

func TestEnvironmentAddressRequiresALowercaseUUIDv4(t *testing.T) {
	h := newHarness(t, false)
	for _, args := range [][]string{
		{"environment", "remove", "mini"},
		{"environment", "upgrade", strings.Replace(peerEnvironmentID, "4000", "7000", 1)},
		{"environment", "login", "A" + peerEnvironmentID[1:]},
		{"run", "--environment-id", "mini", "task"},
		{"read", "ses_1", "--environment-id", "mini"},
		{"api", "session.read", "--session-id", "ses_1", "--environment-id", "mini"},
		{"api", "session.run", "--prompt", "task", "--environment-id", "mini"},
		{"api", "environment.remove", "--data", `{"environmentId":"mini"}`},
	} {
		out := h.run(t, args)
		if out.Code != 2 || !strings.Contains(out.Stderr, "UUID") || h.sentinelRan() {
			t.Errorf("%q: %+v", args, out)
		}
	}
}

func TestControlPathIsTheOneVibestdUses(t *testing.T) {
	t.Setenv("VIBEST_HOME", "/home/.vibest")
	if got := controlPath("root@h:2222"); got != "/home/.vibest/ssh-635ef4b2315d" {
		t.Fatalf("got %s", got)
	}
}

func TestEnvironmentAddOffersHCOnlyWhenNoRuntimeIsOnline(t *testing.T) {
	answer := func(status, runtimes string) []byte {
		return []byte(`{"environment":{"name":"mb","environmentId":"` + peerEnvironmentID + `","target":{"type":"ssh","destination":"u@b"},"status":"` + status + `","runtimes":[` + runtimes + `]},"notes":[]}`)
	}
	none := answer("connected", `{"runtime":"hc","status":"offline","reason":"no herdr-core answers"},{"runtime":"herdr","status":"blocked","reason":"no terminal"}`)
	command := "hc machine add --name mb --install u@b"
	for _, tc := range []struct {
		name        string
		added       []byte
		hc          string
		install     bool
		interactive bool
		input       string
		ran         bool
		note        string
	}{
		{name: "a runtime online there", added: answer("connected", `{"runtime":"herdr","status":"online"}`), hc: "/bin/hc", install: true, interactive: true},
		{name: "not connected", added: answer("needs_login", ""), hc: "/bin/hc", install: true},
		{name: "none, yes on a terminal", added: none, hc: "/bin/hc", interactive: true, input: "y\n", ran: true},
		{name: "none, the default no on a terminal", added: none, hc: "/bin/hc", interactive: true, input: "\n", note: command},
		{name: "none, no terminal, no --install", added: none, hc: "/bin/hc", note: command + " copies this machine's hc there, as vibest environment add mb u@b --install does when adding"},
		{name: "none, --install", added: none, hc: "/bin/hc", install: true, ran: true},
		{name: "none, no hc here to copy", added: none, install: true, note: hcInstallScript + ", then run " + command},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ui := newOnboardUI(tc.interactive, tc.input)
			var ran []string
			code, err := offerHC(ui, tc.install, "mb", "u@b", tc.added, tc.hc, func(file string, args ...string) int {
				ran = append([]string{file}, args...)
				return 0
			})
			if code != 0 || err != nil {
				t.Fatalf("%d %v", code, err)
			}
			if want := "/bin/hc machine add --name mb --install u@b"; (strings.Join(ran, " ") == want) != tc.ran {
				t.Fatalf("ran %q", ran)
			}
			if tc.note == "" && len(ui.stderr) > 0 || tc.note != "" && !anyLine(ui.stderr, func(line string) bool { return strings.Contains(line, tc.note) }) {
				t.Fatalf("stderr %q", ui.stderr)
			}
			if anyLine(ui.stderr, func(line string) bool { return strings.Contains(line, "hc server start") }) {
				t.Fatalf("stderr %q", ui.stderr)
			}
		})
	}
	ui := newOnboardUI(false, "")
	if code, err := offerHC(ui, true, "mb", "u@b", none, "/bin/hc", func(string, ...string) int { return 3 }); code != 1 || err == nil || !strings.Contains(err.Error(), command) {
		t.Fatalf("%d %v", code, err)
	}
}
