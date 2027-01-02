package cli

import (
	"bufio"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

type setupUI struct {
	interactive bool
	answers     []string
	stdout      []string
}

func (u *setupUI) IsInteractive() bool { return u.interactive }

func (u *setupUI) AskChoice(string, []string) (int, bool) { return 0, false }

func (u *setupUI) AskDefault(string, []string, int) (int, bool) { return 0, false }

func (u *setupUI) AskConfirm(_ string, defaultYes bool) bool {
	if len(u.answers) == 0 {
		return parseConfirmAnswer("", false, defaultYes)
	}
	line := u.answers[0]
	u.answers = u.answers[1:]
	return parseConfirmAnswer(line, true, defaultYes)
}

func (u *setupUI) WriteStdout(line string) { u.stdout = append(u.stdout, line) }

func (u *setupUI) WriteStderr(string) {}

func setupServer(t *testing.T, answer func(testkit.Request) (string, string)) string {
	t.Helper()
	socket := filepath.Join(testkit.TempDir(t), "vibest.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
			status, body := answer(request)
			_ = testkit.WriteJSONResponse(conn, status, body)
			_ = conn.Close()
		}
	}()
	return socket
}

func TestSetupHarnessesAsksThreeLinesAndWritesOnlyOnYes(t *testing.T) {
	before := homes
	homes = Home{User: "/h", Vibest: "/h/.vibest"}
	t.Cleanup(func() { homes = before })
	var mu sync.Mutex
	var installed []string
	socket := setupServer(t, func(request testkit.Request) (string, string) {
		switch {
		case request.Method == "GET" && request.Route == "/api/harness":
			return "200 OK", `{"data":[{"harnessId":"agy","binary":"agy","status":{"type":"setup","message":"not set up","setup":["vibest","harness","setup","agy"]},"listing":{"type":"pending"}}],"cursor":{}}`
		case request.Method == "GET" && strings.HasSuffix(request.Route, "/setup"):
			return "200 OK", `{"data":[{"harness":"agy","description":"Register the plugin","file":"/h/.gemini/config/plugins.json","before":"{\"entries\":[]}","after":"{\"entries\":[{\"path\":\"/p\"}]}"}],"cursor":{}}`
		case request.Method == "POST" && request.Route == "/api/experimental/harness/agy/setup":
			mu.Lock()
			installed = append(installed, request.Body)
			mu.Unlock()
			return "204 No Content", ""
		}
		return "404 Not Found", "{}"
	})
	client := api.Unix(socket)
	for answer, calls := range map[string]int{"n": 0, "": 0, "y": 1, "yes": 1} {
		mu.Lock()
		installed = nil
		mu.Unlock()
		ui := &setupUI{interactive: true, answers: []string{answer}}
		if _, err := setupHarnesses(client, ui, nil); err != nil {
			t.Fatal(err)
		}
		mu.Lock()
		got := installed
		mu.Unlock()
		if len(got) != calls {
			t.Fatalf("answer %q: %d installs", answer, len(got))
		}
		if calls == 1 && configJSON(t, got[0]) != `{"reviewed":"{\"entries\":[]}"}` {
			t.Fatalf("install body %s", got[0])
		}
		asked := "Antigravity needs one entry to work with Vibest:\n  ~/.gemini/config/plugins.json → ~/.vibest/harness/plugins/agy"
		if ui.stdout[0] != asked {
			t.Fatalf("asked %q", ui.stdout)
		}
	}
	mu.Lock()
	installed = nil
	mu.Unlock()
	if _, err := setupHarnesses(client, &setupUI{interactive: true}, nil); err != nil {
		t.Fatal(err)
	}
	_, err := setupHarnesses(client, &setupUI{answers: []string{"y"}}, nil)
	mu.Lock()
	unasked := len(installed)
	mu.Unlock()
	if unasked != 0 {
		t.Fatalf("no answer or no terminal: %d installs", unasked)
	}
	if err == nil || !strings.Contains(err.Error(), "run vibest harness setup on an interactive terminal") {
		t.Fatalf("non-interactive: %v", err)
	}
}

func TestHarnessSetupSaysWhenNothingNeedsSetup(t *testing.T) {
	dir := testkit.TempDir(t)
	_ = os.Remove(filepath.Join(dir, "vibest.sock"))
	listener, err := net.Listen("unix", filepath.Join(dir, "vibest.sock"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
			status, body := "404 Not Found", "{}"
			switch {
			case request.Route == "/api/server/ping":
				status, body = "200 OK", `{"protocol":`+sock.Protocol+`,"version":"`+Version+`"}`
			case request.Route == "/api/harness":
				status, body = "200 OK", `{"data":[{"harnessId":"pi","binary":"pi","status":{"type":"available"},"listing":{"type":"pending"}}],"cursor":{}}`
			case strings.HasSuffix(request.Route, "/setup"):
				status, body = "200 OK", `{"data":[],"cursor":{}}`
			}
			_ = testkit.WriteJSONResponse(conn, status, body)
			_ = conn.Close()
		}
	}()
	out := baseCommand(dir, vibestBin, dir, "harness", "setup").run(t)
	configWant(t, out, 0, "Every installed harness needs no setup.\n", "")
}
