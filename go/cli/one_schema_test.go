package cli

import "testing"

const sessionAckBody = `{"sessionId":"ses_1","machine":"mini","message":"stopped","notes":[{"message":"note"}]}`

const projectInfoBody = `{"projectId":"prj_1","directory":"/repo","archivedAt":null,"repositories":[{"path":"/repo","identity":"github.com/o/r"}]}`

func TestCLIPrintsTheResponseBodyUnchanged(t *testing.T) {
	version := binaryVersion(t)
	cases := []struct {
		argv []string
		body string
	}{
		{[]string{"project", "ls"}, `{"data":[` + projectInfoBody + `],"cursor":{"next":"n"}}`},
		{[]string{"project", "add", "/tmp/repo"}, projectInfoBody},
		{[]string{"send", "ses_1", "hi"}, sessionAckBody},
		{[]string{"interrupt", "ses_1"}, sessionAckBody},
		{[]string{"stop", "ses_1"}, sessionAckBody},
		{[]string{"handoff", "ses_1", "--harness", "pi"}, sessionAckBody},
		{[]string{"session", "link", "ses_1", "ses_2"}, `{"edges":[{"from":{"sessionId":"ses_1"},"to":{"sessionId":"ses_2","machine":"mini"}}]}`},
		{[]string{"issue", "get", "1"}, `{"issue":{"issueId":"iss_1","projectId":"prj_1","number":1,"title":"T","status":"todo","sessions":["ses_1"],"artifacts":[]},"sessions":[]}`},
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
