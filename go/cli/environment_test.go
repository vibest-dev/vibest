package cli

import (
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"rsc.io/qr"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func TestEnvironmentLsAndRemovePrintTheBody(t *testing.T) {
	h := newHarness(t, false)
	environments := `{"data":[{"name":"mini","target":{"type":"ssh","destination":"u@mini"},"environmentId":"` + peerEnvironmentID + `","status":"connected","version":"0.1","runtimes":[{"runtime":"hc","status":"online"}],"here":[{"runtime":"hc","visible":true,"as":"mini"}],"notes":[]}],"cursor":{},"environmentId":"` + localEnvironmentID + `","guests":[]}`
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
	added := `{"environment":{"name":"mini","environmentId":"` + peerEnvironmentID + `","target":{"type":"ssh","destination":"user@host"},"status":"connected","version":"0.2.0"},"notes":[{"plugin":null,"message":"ok","fix":null},{"plugin":"vibest.hc","message":"warn","fix":"run hc"}]}`
	page := `{"environmentId":"` + localEnvironmentID + `","data":[{"name":"mini","environmentId":"` + peerEnvironmentID + `","target":{"type":"ssh","destination":"user@host"},"status":"connected","runtimes":[{"runtime":"hc","status":"online"}]}],"cursor":{},"guests":[]}`
	out, reqs := h.mockScript(t, []string{"environment", "add", "mini", "user@host"}, ok200(pingWith("0.0.1", `"projectClone":true`)), ok200(added), ok200(page))
	configWant(t, out, 0, added+"\n", "")
	if len(reqs) != 3 || reqs[1].Method != "POST" || reqs[1].Route != "/api/environment" || reqs[1].Body != `{"name":"mini","target":{"type":"ssh","destination":"user@host"}}` || reqs[2].Method != "GET" || reqs[2].Route != "/api/environment" {
		t.Fatalf("requests %+v", reqs)
	}
	t.Setenv("PATH", h.dir)
	status, body, want := contractError(t, "EnvironmentAlreadyAdded")
	already, _ := h.configCall(t, []string{"environment", "add", "mini2", "user@host"}, status, body)
	configWant(t, already, 1, "", want)
	if h.sentinelRan() {
		t.Fatal("the CLI stub ran")
	}
}

func TestEnvironmentAddTakesOneAddressOrOneCode(t *testing.T) {
	h := newHarness(t, false)
	for _, args := range [][]string{
		{"--ssh", "user@host", "--invite", "vbi1_abc"},
		{"user@host", "--invite", "vbi1_abc"},
		{"user@host", "--ssh", "user@host"},
	} {
		out := h.run(t, append([]string{"environment", "add", "mini"}, args...))
		if out.Code != 2 || !strings.HasPrefix(out.Stderr, "InvalidInput: give only one of --ssh <address>, <address> and --invite <code>\n") || strings.Contains(out.Stderr, "vbi1_") {
			t.Errorf("%q: %+v", args, out)
		}
	}
	for _, args := range [][]string{{"vbi1_abc"}, {"--ssh", "vbi1_abc"}} {
		out := h.run(t, append([]string{"environment", "add", "mini"}, args...))
		configWant(t, out, 1, "", "InvalidInput: that is an invite code, not an ssh address; run vibest environment add mini --invite <code>\n")
	}
}

func TestEnvironmentLoginFindsTheSavedTargetByUUIDAndReconnectsLocally(t *testing.T) {
	h := newHarness(t, false)
	t.Setenv("PATH", h.dir)
	testkit.WriteExecutable(t, filepath.Join(h.dir, "ssh"), `#!/bin/sh
case "$*" in *' -- user@host exit') exit 0;; *) exit 1;; esac
`)
	peer := `{"name":"mini","environmentId":"` + peerEnvironmentID + `","target":{"type":"ssh","destination":"user@host"},"status":"connected"}`
	page := `{"environmentId":"` + localEnvironmentID + `","data":[` + peer + `],"cursor":{},"guests":[]}`
	out, reqs := h.mockScript(t, []string{"environment", "login", peerEnvironmentID}, ok200(fullPing()), ok200(page), ok200(peer))
	if out.Code != 0 || len(reqs) != 3 || reqs[1].Route != "/api/environment" || reqs[2].Method != "POST" || reqs[2].Route != "/api/environment/"+peerEnvironmentID+"/connect" || reqs[2].Headers[sock.HeaderEnvironmentID] != "" {
		t.Fatalf("%+v %+v", out, reqs)
	}
}

func TestAnEnvironmentAddedByCodeIsUpgradedByItsOwnVibestd(t *testing.T) {
	h := newHarness(t, false)
	peer := func(status, version string) string {
		return `{"name":"mini","environmentId":"` + peerEnvironmentID + `","target":{"type":"iroh"},"status":"` + status + `","version":"` + version + `"}`
	}
	page := `{"environmentId":"` + localEnvironmentID + `","data":[` + peer("needs_upgrade", "0.0.1") + `],"cursor":{},"guests":[]}`
	now := peer("connected", testVersion(t))
	out, reqs := h.mockScript(t, []string{"environment", "upgrade", peerEnvironmentID}, ok200(pingWith(testVersion(t), "")), ok200(page), ok200(now))
	if out.Code != 0 || out.Stdout != now+"\n" || len(reqs) != 3 || reqs[2].Method != "POST" || reqs[2].Route != "/api/environment/"+peerEnvironmentID+"/upgrade" || reqs[2].Body != `{"restartAgents":false}` {
		t.Fatalf("%+v %+v", out, reqs)
	}
}

func TestAnUpgradeOverAnInviteNeedsVibestdOnTheVersionOfTheCommand(t *testing.T) {
	h := newHarness(t, false)
	page := `{"environmentId":"` + localEnvironmentID + `","data":[{"name":"mini","environmentId":"` + peerEnvironmentID + `","target":{"type":"iroh"},"status":"connected","version":"0.0.1"}],"cursor":{},"guests":[]}`
	for version, next := range map[string]string{"0.0.1": "Run vibest server restart here first", "999.0.0": "Run vibest upgrade here first"} {
		out, reqs := h.mockScript(t, []string{"environment", "upgrade", peerEnvironmentID}, ok200(pingWith(version, "")), ok200(page))
		if out.Code != 1 || out.Stdout != "" || len(reqs) != 2 || !strings.Contains(out.Stderr, "vibestd here runs "+version) || !strings.Contains(out.Stderr, next) {
			t.Fatalf("%s: %+v %+v", version, out, reqs)
		}
	}
}

func TestAnInviteOfAVibestdThatLetsInNoPhoneIsTheCommandAlone(t *testing.T) {
	h := newHarness(t, false)
	out, reqs := h.mockScript(t, []string{"environment", "invite"}, ok200(pingWith("0.0.8", "")), ok200(`{"code":"vbi1_abc","name":"mini","expiresAt":1}`))
	if out.Code != 0 || out.Stdout != "vibest environment add mini --invite vbi1_abc\n" || len(reqs) != 2 {
		t.Fatalf("%+v %+v", out, reqs)
	}
}

func TestEnvironmentAddressRequiresALowercaseUUIDv4(t *testing.T) {
	h := newHarness(t, false)
	for _, args := range [][]string{
		{"environment", "upgrade", strings.Replace(peerEnvironmentID, "4000", "7000", 1)},
		{"environment", "login", "A" + peerEnvironmentID[1:]},
		{"run", "--environment", "A" + peerEnvironmentID[1:], "task"},
		{"read", "ses_1", "--environment", "A" + peerEnvironmentID[1:]},
	} {
		out := h.run(t, args)
		if out.Code != 2 || !strings.Contains(out.Stderr, "UUID") || h.sentinelRan() {
			t.Errorf("%q: %+v", args, out)
		}
	}
}

const (
	boxEnvironmentID   = "00000000-0000-4000-8000-000000000003"
	otherEnvironmentID = "00000000-0000-4000-8000-000000000004"
	deviceID           = "00000000-0000-4000-8000-000000000005"
	namedPage          = `{"environmentId":"` + localEnvironmentID + `","data":[` +
		`{"name":"mini","environmentId":"` + peerEnvironmentID + `","target":{"type":"ssh","destination":"u@mini"},"status":"connected"},` +
		`{"name":"box","environmentId":"` + boxEnvironmentID + `","target":{"type":"ssh","destination":"u@box"},"status":"needs_login"},` +
		`{"name":"box","environmentId":"` + otherEnvironmentID + `","target":{"type":"iroh"},"status":"unreachable"}],"cursor":{},` +
		`"guests":[{"environmentId":"` + otherEnvironmentID + `","name":"laptop","connected":true,"createdAt":1}],` +
		`"devices":[{"deviceId":"` + deviceID + `","name":"iPhone","connected":false,"createdAt":1,"usedAt":1}]}`
	ambiguousBox = "AmbiguousEnvironment: 2 environments are named box:\n" +
		"  box, ssh u@box, needs_login, " + boxEnvironmentID + "\n" +
		"  box, invite code, unreachable, " + otherEnvironmentID + "\n" +
		"Next: Use the UUID of the one you mean.\n"
	unknownBoxx = "EnvironmentNotFound: unknown environment \"boxx\"\nNext: Run `vibest environment ls` and use a listed name or UUID.\n"
)

func TestAnEnvironmentNameIsMatchedExactlyAndAskedWhenSeveralHaveIt(t *testing.T) {
	var page api.EnvironmentListResponse
	if err := api.Decode([]byte(namedPage), &page); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name        string
		interactive bool
		input       string
		id          string
		failure     string
	}{
		{name: "mini", id: peerEnvironmentID},
		{name: "box", interactive: true, input: "2\n", id: otherEnvironmentID},
		{name: "box", interactive: true, failure: ambiguousBox},
		{name: "box", failure: ambiguousBox},
		{name: "boxx", interactive: true, failure: unknownBoxx},
	} {
		id, err := environmentNamed(newScriptedUI(tc.interactive, tc.input), tc.name, savedEnvironments(page))
		if id != tc.id || (err == nil) != (tc.failure == "") || err != nil && err.Error()+"\n" != tc.failure {
			t.Errorf("%+v: %q %v", tc, id, err)
		}
	}
}

func TestCommandsSendTheUUIDOfANamedEnvironment(t *testing.T) {
	h := newHarness(t, false)
	removed := `{"environmentId":"` + peerEnvironmentID + `","name":"mini","notes":[]}`
	out, reqs := h.mockScript(t, []string{"environment", "remove", "mini"}, ok200(namedPage), ok200(removed))
	if out.Code != 0 || len(reqs) != 2 || reqs[0].Route != "/api/environment" || reqs[1].Method != "DELETE" || reqs[1].Route != "/api/environment/"+peerEnvironmentID {
		t.Errorf("remove: %+v %+v", out, reqs)
	}
	revoked := `{"environmentId":"` + otherEnvironmentID + `","name":"laptop"}`
	out, reqs = h.mockScript(t, []string{"environment", "revoke", "laptop"}, ok200(namedPage), ok200(revoked))
	if out.Code != 0 || len(reqs) != 2 || reqs[1].Method != "DELETE" || reqs[1].Route != "/api/environment/guest/"+otherEnvironmentID {
		t.Errorf("revoke: %+v %+v", out, reqs)
	}
	revoked = `{"environmentId":"` + localEnvironmentID + `","deviceId":"` + deviceID + `","name":"iPhone"}`
	out, reqs = h.mockScript(t, []string{"environment", "revoke", "iphone"}, ok200(namedPage), ok200(revoked))
	if out.Code != 0 || len(reqs) != 2 || reqs[1].Method != "DELETE" || reqs[1].Route != "/api/environment/guest/"+deviceID {
		t.Errorf("revoke a device: %+v %+v", out, reqs)
	}
	out, reqs = h.mockScript(t, []string{"read", "ses_1", "--environment", "mini"}, ok200(namedPage), ok200(`{"text":"hi"}`))
	if out.Code != 0 || len(reqs) != 2 || reqs[0].Headers[sock.HeaderEnvironmentID] != "" || reqs[1].Route != "/api/session/ses_1/read" || reqs[1].Headers[sock.HeaderEnvironmentID] != peerEnvironmentID {
		t.Errorf("read: %+v %+v", out, reqs)
	}
	for args, failure := range map[string]string{"environment remove box": ambiguousBox, "environment remove boxx": unknownBoxx, "read ses_1 --environment box": ambiguousBox} {
		out, reqs = h.mockScript(t, strings.Fields(args), ok200(namedPage))
		if len(reqs) != 1 {
			t.Errorf("%s: requests %+v", args, reqs)
		}
		configWant(t, out, 1, "", failure)
	}
}

func TestRunSendsTheUUIDOfANamedEnvironmentInItsBody(t *testing.T) {
	h := newHarness(t, false)
	server := spawnScriptedServer(t, h.sock, ok200(namedPage), ok200(fullPing()), ok200(sessionAckBody))
	out := h.run(t, []string{"run", "--environment", "mini", "--harness", "pi", "task"}, "VIBEST_SESSION_ID="+firstSessionID)
	reqs := server.wait(t)
	if out.Code != 0 || len(reqs) != 3 || reqs[2].Route != "/api/session/run" || decoded(t, reqs[2].Body).(map[string]any)["environmentId"] != peerEnvironmentID {
		t.Fatalf("%+v %+v", out, reqs)
	}
}

func TestControlPathIsTheOneVibestdUses(t *testing.T) {
	useVibestHome(t, "/home/.vibest")
	if got := controlPath("root@h:2222"); got != "/home/.vibest/ssh-635ef4b2315d" {
		t.Fatalf("got %s", got)
	}
}

func TestEnvironmentAddOffersHCOnlyWhenNoRuntimeIsOnline(t *testing.T) {
	answer := func(status, runtimes string) api.EnvironmentInfo {
		var listed api.EnvironmentInfo
		if err := api.Decode([]byte(`{"name":"mb","environmentId":"`+peerEnvironmentID+`","target":{"type":"ssh","destination":"u@b"},"status":"`+status+`","runtimes":[`+runtimes+`]}`), &listed); err != nil {
			t.Fatal(err)
		}
		return listed
	}
	none := answer("connected", `{"runtime":"hc","status":"offline","reason":"no herdr-core answers"},{"runtime":"herdr","status":"blocked","reason":"no terminal"}`)
	command := "hc machine add --name mb --install u@b"
	for _, tc := range []struct {
		name        string
		added       api.EnvironmentInfo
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
		{name: "none, Enter on a terminal", added: none, hc: "/bin/hc", interactive: true, input: "\n", ran: true},
		{name: "none, no on a terminal", added: none, hc: "/bin/hc", interactive: true, input: "n\n", note: command},
		{name: "none, no terminal, no --install", added: none, hc: "/bin/hc", note: command + " copies this machine's hc there, as vibest environment add mb --ssh u@b --install does when adding"},
		{name: "none, --install", added: none, hc: "/bin/hc", install: true, ran: true},
		{name: "none, no hc here to copy", added: none, install: true, note: hcInstallScript + ", then run " + command},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ui := newScriptedUI(tc.interactive, tc.input)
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
	ui := newScriptedUI(false, "")
	if code, err := offerHC(ui, true, "mb", "u@b", none, "/bin/hc", func(string, ...string) int { return 3 }); code != 1 || err == nil || !strings.Contains(err.Error(), command) {
		t.Fatalf("%d %v", code, err)
	}
}

func TestQRTextLeavesTheTopOfEveryLineToTheBackgroundBecauseFontsDoNotReachIt(t *testing.T) {
	const link = "vibest://connect?link=0123456789abcdef0123456789abcdef"
	drawn, err := qrText(link)
	if err != nil {
		t.Fatal(err)
	}
	code, err := qr.Encode(link, qr.L)
	if err != nil {
		t.Fatal(err)
	}
	cell := regexp.MustCompile("\x1b\\[38;5;(16|231);48;5;(16|231)m([ ▄])")
	width := code.Size + 2*qrMargin
	rows := strings.Split(strings.TrimSuffix(drawn, "\n"), "\n")
	if len(rows) != (width+1)/2 {
		t.Fatalf("%d rows for a code %d wide", len(rows), width)
	}
	for row, line := range rows {
		cells := cell.FindAllStringSubmatch(line, -1)
		if len(cells) != width || cell.ReplaceAllString(line, "") != "\x1b[0m" {
			t.Fatalf("row %d has %d cells of %d: %q", row, len(cells), width, line)
		}
		for column, found := range cells {
			x, y := column-qrMargin, row*2-qrMargin
			top, bottom := code.Black(x, y), code.Black(x, y+1)
			if (found[2] == "16") != top || (found[1] == "16") != bottom || (found[3] == " ") != (top == bottom) {
				t.Fatalf("the cell at %d, %d is not the one of the code", x, y)
			}
		}
	}
}
