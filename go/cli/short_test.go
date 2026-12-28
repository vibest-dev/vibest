package cli

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	hereRow = `{"environmentId":"` + localEnvironmentID + `","sessionId":"ses_1","projectId":"prj_1","parentSessionId":null,"title":"Main","agent":"coordinator","harness":"claude","provider":null,"model":null,"runtime":"herdr","directory":"/repo","terminal":null,"to":[],"task":null,"execution":{"executionId":4,"outcome":null,"summary":"","endedAt":null},"state":"running","needs":null,"createdAt":0,"activeAt":0}`
	peerRow = `{"environmentId":"` + peerEnvironmentID + `","sessionId":"ses_2","projectId":"prj_1","parentSessionId":"ses_1","title":"Tests","agent":"general","harness":"pi","provider":"p","model":"m","runtime":"hc","directory":"/there","terminal":null,"to":[],"task":"do it","execution":{"executionId":9,"outcome":"completed","summary":"Tests pass","endedAt":7},"state":"open","createdAt":1,"activeAt":2}`

	shortHereRow = `{"sessionId":"ses_1","parentSessionId":null,"title":"Main","harness":"claude","execution":{"outcome":null,"summary":""},"state":"running"}`
	shortPeerRow = `{"environmentId":"` + peerEnvironmentID + `","sessionId":"ses_2","parentSessionId":"ses_1","title":"Tests","harness":"pi","execution":{"outcome":"completed","summary":"Tests pass"},"state":"open"}`

	botHereRow = `{"sessionId":"ses_1","projectId":"prj_1","activeAt":0,"title":"Main","harness":"claude","execution":{"outcome":null,"summary":""},"state":"running"}`

	pageEnd   = `],"cursor":{"next":"c2"},"environments":[]}`
	issueHead = `{"issue":{"issueId":"iss_1","projectId":"prj_1","number":1,"title":"Ship","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2},"sessions":[`
)

func TestAnAgentReadsShortSessionsAndAPersonOrFullReadsThemWhole(t *testing.T) {
	for _, c := range []struct {
		args  []string
		whole string
		short string
	}{
		{[]string{"ls"}, `{"data":[` + hereRow + "," + peerRow + pageEnd, `{"data":[` + shortHereRow + "," + shortPeerRow + pageEnd},
		{[]string{"issue", "get", "1"}, issueHead + hereRow + "," + peerRow + "]}", issueHead + shortHereRow + "," + shortPeerRow + "]}"},
	} {
		for _, run := range []struct {
			args  []string
			env   []string
			steps []*mockStep
			want  string
		}{
			{c.args, []string{"VIBEST_SESSION_ID=ses_1"}, []*mockStep{ok200(c.whole), ok200(localEnvironments)}, c.short},
			{append(c.args[:len(c.args):len(c.args)], "--full"), []string{"VIBEST_SESSION_ID=ses_1"}, []*mockStep{ok200(c.whole)}, c.whole},
			{c.args, nil, []*mockStep{ok200(c.whole)}, c.whole},
			{[]string{"ls"}, []string{"VIBEST_SESSION_ID=ses_1", "VIBEST_BOT=1"}, []*mockStep{ok200(`{"data":[` + hereRow + pageEnd), ok200(localEnvironments)}, `{"data":[` + botHereRow + pageEnd},
		} {
			h := newHarness(t, false)
			server := spawnScriptedServer(t, h.sock, run.steps...)
			out := h.run(t, run.args, run.env...)
			server.wait(t)
			if out.Code != 0 || out.Stdout != run.want+"\n" {
				t.Errorf("%q %v:\n%+v\nwant %s", run.args, run.env, out, run.want)
			}
		}
	}
}

func TestAnAgentReadsShortSessionsFromAnAnswerSavedToAFile(t *testing.T) {
	for _, c := range []struct {
		rows  int
		short bool
	}{{60, true}, {400, false}} {
		h := newHarness(t, false)
		file := filepath.Join(h.dir, "answer.json")
		if err := os.WriteFile(file, []byte(`{"data":[`+strings.Repeat(hereRow+",", c.rows-1)+hereRow+pageEnd), 0o600); err != nil {
			t.Fatal(err)
		}
		saved := `{"truncated":true,"outputFile":"` + file + `","byteCount":30000,"outputType":"SessionPage"}`
		want := saved
		if c.short {
			want = `{"data":[` + strings.Repeat(shortHereRow+",", c.rows-1) + shortHereRow + pageEnd
		}
		server := spawnScriptedServer(t, h.sock, malformed("200 OK", saved), ok200(localEnvironments))
		out := h.run(t, []string{"ls"}, "VIBEST_SESSION_ID=ses_1")
		server.wait(t)
		if out.Code != 0 || out.Stdout != want+"\n" {
			t.Errorf("%d rows: %+v", c.rows, out)
		}
	}
}
