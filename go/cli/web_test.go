package cli

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/internal/testkit"
)

func TestWebOpensHomeInTheBrowserAndPrintsTheLink(t *testing.T) {
	h := newHarness(t, false)
	link := "http://127.0.0.1:4000/auth/enter?ticket=t&next=%2F"
	bin := filepath.Join(h.dir, "opener-bin")
	opened := filepath.Join(h.dir, "opened")
	for _, name := range []string{"open", "xdg-open"} {
		testkit.WriteExecutable(t, filepath.Join(bin, name), "#!/bin/sh\nprintf '%s' \"$1\" > "+opened+"\n")
	}
	path := "PATH=" + bin + string(os.PathListSeparator) + os.Getenv("PATH")

	for _, c := range []struct {
		args []string
		open bool
	}{{[]string{"web"}, true}, {[]string{"web", "--no-open"}, false}} {
		_ = os.Remove(opened)
		_ = os.Remove(h.sock)
		server := spawnScriptedServer(t, h.sock, ok200(pingReply(true)), ok200(`{"url":"`+link+`"}`))
		out := h.run(t, c.args, path)
		reqs := server.wait(t)
		if out.Code != 0 || out.Stdout != link+"\n" || len(reqs) != 2 || reqs[1].Method != "POST" || reqs[1].Route != "/api/web" || reqs[1].Body != `{"next":"/"}` {
			t.Fatalf("%v: %+v %+v", c.args, out, reqs)
		}
		got := ""
		for deadline := time.Now().Add(5 * time.Second); c.open && got == "" && time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
			data, _ := os.ReadFile(opened)
			got = string(data)
		}
		if !c.open {
			time.Sleep(200 * time.Millisecond)
			data, _ := os.ReadFile(opened)
			got = string(data)
		}
		if want := map[bool]string{true: link, false: ""}[c.open]; got != want {
			t.Errorf("%v: opener got %q, want %q", c.args, got, want)
		}
	}
}
