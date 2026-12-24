package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/api"
)

func TestTurnRestoreShowsEveryFileAndAsks(t *testing.T) {
	plan := api.TurnRestore{
		SessionId:   "ses_1",
		ExecutionId: new(api.Float(2)),
		Directory:   "/repo",
		Files: []api.TurnRestoreFile{
			{File: "a.ts", Status: api.TurnRestoreFileStatusModified},
			{File: "old.ts", Status: api.TurnRestoreFileStatusAdded},
			{File: "mine.ts", Status: api.TurnRestoreFileStatusDeleted, Outside: true},
		},
		Left:  []string{"data"},
		Older: &api.TurnRestoreOlder{Ref: "refs/vibest/turns/ses_1/3/undone-c1", Files: []string{"notes.md"}},
	}
	shown := "Go back to before turn 2 of ses_1 in /repo:\n  write  a.ts\n  write  old.ts\n  remove mine.ts (changed outside its turns)\n  left as it is: data\nvibest turn restore will not bring these back (Git keeps them in refs/vibest/turns/ses_1/3/undone-c1):\n  notes.md"
	yes := &setupUI{answers: []string{""}}
	if !confirmRestore(plan, yes) || len(yes.stdout) != 1 || yes.stdout[0] != shown {
		t.Fatalf("Enter goes on after the list: %q", yes.stdout)
	}
	no := &setupUI{answers: []string{"n"}}
	if confirmRestore(plan, no) || len(no.stdout) != 2 || no.stdout[1] != "No file was changed." {
		t.Fatalf("n changes nothing: %q", no.stdout)
	}
	returning := restorePlan(api.TurnRestore{SessionId: "ses_1", Directory: "/repo", Files: plan.Files[:1]})
	if want := "Return the files of ses_1 in /repo to before going back:\n  write  a.ts"; returning != want {
		t.Fatalf("got %q, want %q", returning, want)
	}
}
