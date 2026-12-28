package cli

import (
	"os"

	"github.com/vibest-dev/vibest/go/sock"
)

const shortHelp = "in an agent session without --full, the same answer with only these fields of each session: sessionId, parentSessionId, title, harness, execution { outcome, summary } and state, and environmentId when it is on another computer"

var (
	shortenedRows  = map[string]string{"session.list": "data", "issue.get": "sessions"}
	shortSession   = []string{"environmentId", "sessionId", "parentSessionId", "title", "harness", "execution", "state"}
	shortForBot    = []string{"environmentId", "sessionId", "projectId", "activeAt", "title", "harness", "execution", "state"}
	shortExecution = []string{"outcome", "summary"}
)

func shortened(caller CallerContext, operation string, data []byte) ([]byte, error) {
	field := shortenedRows[operation]
	if field == "" || !caller.Minimal {
		return data, nil
	}
	answer, err := parseAnswer(data)
	if err != nil {
		return nil, err
	}
	file, spilled := member(answer, "outputFile").(string)
	if spilled {
		whole, err := os.ReadFile(file)
		if err != nil {
			return data, nil
		}
		if answer, err = parseAnswer(whole); err != nil {
			return nil, err
		}
	}
	rows, _ := member(answer, field).([]any)
	if len(rows) == 0 {
		return data, nil
	}
	here, err := caller.environments()
	if err != nil {
		return nil, err
	}
	fields := shortSession
	if _, bot := sock.NonEmptyEnv("VIBEST_BOT"); bot && operation == "session.list" {
		fields = shortForBot
	}
	short := make([]any, len(rows))
	for i, row := range rows {
		short[i] = shortRow(row, here.EnvironmentID, fields)
	}
	text := []byte(sock.JSON(answer.(*sock.Object).Set(field, short)))
	if spilled && len(text) > SpillBytes {
		return data, nil
	}
	return text, nil
}

func shortRow(row any, here string, fields []string) any {
	session, ok := row.(*sock.Object)
	if !ok {
		return row
	}
	if member(session, "environmentId") == here {
		fields = fields[1:]
	}
	short := ordered(fields, session)
	if execution, ok := member(session, "execution").(*sock.Object); ok {
		short.Set("execution", ordered(shortExecution, execution))
	}
	return short
}
