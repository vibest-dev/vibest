package cli

import (
	"errors"

	"github.com/vibest-dev/vibest/go/sock"
)

func sessionCommand() *Command {
	return &Command{
		Name:      "session",
		About:     "Messaging links between sessions",
		LongAbout: "Manage messaging links between sessions in a project",
		Subcommands: []*Command{
			{
				Name:  "link",
				About: "Add messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
				Args: []*Arg{
					{ID: "ids", Help: "Session ids (ses_…), or unique prefixes of them", ValueName: "id", Action: Append, Min: 1, Max: Unbounded, Required: true},
					{ID: "to", Long: "to", Help: "Link or unlink directed edges from the positional sessions to each --to session", ValueName: "to", Action: Append},
					{ID: "chain", Long: "chain", Help: "Link or unlink directed edges in sequence: id1 -> id2 -> id3", Action: SetTrue},
				},
				Run: sessionLink,
			},
			{
				Name:  "unlink",
				About: "Remove messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
				Args: []*Arg{
					{ID: "ids", Help: "Session ids (ses_…), or unique prefixes of them", ValueName: "id", Action: Append, Min: 1, Max: Unbounded, Required: true},
					{ID: "to", Long: "to", Help: "Link or unlink directed edges from the positional sessions to each --to session", ValueName: "to", Action: Append},
					{ID: "chain", Long: "chain", Help: "Link or unlink directed edges in sequence: id1 -> id2 -> id3", Action: SetTrue},
				},
				Run: sessionUnlink,
			},
		},
	}
}

func sessionLink(m *Matches) int {
	return sessionLinks("/api/session/link", m)
}

func sessionUnlink(m *Matches) int {
	return sessionLinks("/api/session/unlink", m)
}

func sessionRefList(ids []string) ([]any, bool) {
	refs := make([]any, len(ids))
	for i, id := range ids {
		if id == "" {
			return nil, false
		}
		refs[i] = sock.NewObject().Set("sessionId", id)
	}
	return refs, true
}

func buildLinkSpec(m *Matches) (*sock.Object, bool) {
	ids, ok := sessionRefList(m.Values("ids"))
	if !ok {
		return nil, false
	}
	to := m.Values("to")
	var spec *sock.Object
	switch {
	case m.Flag("chain"):
		spec = sock.NewObject().Set("type", "chain").Set("sessions", ids)
	case len(to) == 0:
		spec = sock.NewObject().Set("type", "mutual").Set("sessions", ids)
	default:
		targets, ok := sessionRefList(to)
		if !ok {
			return nil, false
		}
		spec = sock.NewObject().Set("type", "directed").Set("from", ids).Set("to", targets)
	}
	return sock.NewObject().Set("spec", spec), true
}

func transformEdgesResponse(value any) (any, bool) {
	edges, ok := member(value, "edges").([]any)
	if !ok {
		return nil, false
	}
	for _, edge := range edges {
		if _, ok := edge.(*sock.Object); !ok {
			return nil, false
		}
		for _, end := range []string{"from", "to"} {
			ref, ok := member(edge, end).(*sock.Object)
			if !ok {
				return nil, false
			}
			stripNullFields(ref, "machine")
		}
	}
	return value, true
}

func sessionLinks(route string, m *Matches) int {
	if m.Flag("chain") && len(m.Values("to")) > 0 {
		WriteStderrLine("InvalidInput: give --chain or --to, not both")
		return 1
	}
	payload, ok := buildLinkSpec(m)
	if !ok {
		WriteStderrLine("InvalidInput: session id must not be empty")
		return 1
	}
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	if !caller.locateProject() {
		return 1
	}
	value, present, err := callAutostart(caller, "POST", route, payload)
	if err == nil && !present {
		err = errors.New(malformedResponse)
	}
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	shaped, ok := transformEdgesResponse(value)
	if !ok || !writeJSONLine(shaped) {
		WriteStderrLine(unexpectedPayload)
		return 1
	}
	return 0
}
