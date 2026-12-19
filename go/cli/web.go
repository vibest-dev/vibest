package cli

import (
	"net/url"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
)

func webCommand() *Command {
	return &Command{
		Name:  "web",
		About: "Print a one-time link, valid for 60 seconds, that opens vibest's web UI in a browser on this machine and signs that browser in (the web.open operation). With no path it opens Home; with a file of this project's folder, such as artifacts/design.md, it opens that document for review. Only the user may run it; an agent session is refused and opens an attention item instead. Example: vibest web artifacts/design.md --to ses_0123456789abABCDEFGHIJKLMN",
		Args: []*Arg{
			{ID: "path", Help: "A file in this project's folder, such as artifacts/design.md. Default: Home", ValueName: "path"},
			{ID: "to", Long: "to", Help: "With a path: the session (ses_…) the document's comments go to", ValueName: "session"},
		},
		Run:    webOpen,
		Prints: "plain text: the link, one line",
	}
}

func webOpen(m *Matches) int {
	path := m.Optional("path")
	to := m.Optional("to")
	if path == nil && to != nil {
		return invalidInput(m, "--to needs a path: the document its comments are about")
	}
	next := "/web/"
	if path != nil {
		caller, ok := callerOf(m)
		if !ok {
			return exitText(noCurrentDir)
		}
		project, err := locateProject(caller.Cwd)
		if err != nil {
			return exitWith(err)
		}
		if project == "" {
			return exitText("vibest web <path> opens a file of a project's folder: run it inside the project")
		}
		next = "/web/p/" + url.PathEscape(project) + "/files/" + escapedPath(*path)
		if to != nil {
			next += "?to=" + url.QueryEscape(*to)
		}
	}
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		_, opened, err := answerAs[api.WebOpenResponse](client.Answer("POST", api.EndpointWebOpen.Path, nil, api.WebOpenRequest{Next: next}))
		if err != nil {
			return 1, err
		}
		WriteStdoutLine(opened.Url)
		return 0, nil
	})
}

func escapedPath(path string) string {
	segments := strings.Split(strings.TrimPrefix(path, "/"), "/")
	for i, segment := range segments {
		segments[i] = url.PathEscape(segment)
	}
	return strings.Join(segments, "/")
}
