package cli

import "testing"

const projectInfoBody = `{"projectId":"prj_1","directory":"/repo","archivedAt":null,"repositories":[{"path":"/repo","identity":"github.com/o/r"}]}`

func TestCLIPrintsTheResponseBodyUnchanged(t *testing.T) {
	version := binaryVersion(t)
	cases := []struct {
		argv []string
		body string
	}{
		{[]string{"project", "ls"}, `{"data":[` + projectInfoBody + `],"cursor":{"next":"n"}}`},
		{[]string{"project", "add", "/tmp/repo"}, projectInfoBody},
		{[]string{"attention", "ls"}, `{"data":[{"attentionId":"att_1","number":1,"summary":"Decide","status":"open","sessionId":"ses_1","createdAt":1,"updatedAt":2}],"cursor":{}}`},
		{[]string{"automation", "ls"}, `{"data":[{"automationId":"aut_1","name":"nightly","status":"active","trigger":{"_tag":"Every","every":"1h"},"action":{"_tag":"Prompt","prompt":"p"},"sessionId":"ses_1","createdAt":1,"updatedAt":2}],"cursor":{}}`},
	}
	for _, c := range cases {
		body := c.body
		got := runParity(t, version, &parityCase{Argv: c.argv, Reply: &body})
		if got.code != 0 || !sameOutput(c.body, got.stdout) {
			t.Errorf("vibest %v printed (exit %d):\n%s\nnot the response body:\n%s\nstderr: %s", c.argv, got.code, got.stdout, c.body, got.stderr)
		}
	}
}
