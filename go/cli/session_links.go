package cli

import "github.com/vibest-dev/vibest/go/sock"

func sessionCommand() *Command {
	return &Command{
		Name:                "session",
		About:               "Messaging links between sessions",
		LongAbout:           "Manage messaging links between sessions in a project",
		SubcommandRequired:  true,
		ArgRequiredElseHelp: true,
		Subcommands: []*Command{
			{
				Name:  "link",
				About: "Add messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
				Args: []*Arg{
					{ID: "ids", Help: "Session ids (ses_…), or unique prefixes of them", ValueName: "IDS", Action: Append, Min: 1, Max: Unbounded, Required: true},
					{ID: "to", Long: "to", Help: "Link or unlink directed edges from the positional sessions to each --to session", ValueName: "TO", Action: Append},
					{ID: "chain", Long: "chain", Help: "Link or unlink directed edges in sequence: id1 -> id2 -> id3", Action: SetTrue},
				},
				Run: sessionLink,
			},
			{
				Name:  "unlink",
				About: "Remove messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
				Args: []*Arg{
					{ID: "ids", Help: "Session ids (ses_…), or unique prefixes of them", ValueName: "IDS", Action: Append, Min: 1, Max: Unbounded, Required: true},
					{ID: "to", Long: "to", Help: "Link or unlink directed edges from the positional sessions to each --to session", ValueName: "TO", Action: Append},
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
		refs[i] = sock.NewObject().Set("id", id)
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
		spec = sock.NewObject().Set("_tag", "Chain").Set("ids", ids)
	case len(to) == 0:
		spec = sock.NewObject().Set("_tag", "Mutual").Set("ids", ids)
	default:
		targets, ok := sessionRefList(to)
		if !ok {
			return nil, false
		}
		spec = sock.NewObject().Set("_tag", "Directed").Set("from", ids).Set("to", targets)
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
		WriteStderrLine("EmptyInput: give --chain or --to, not both")
		return 1
	}
	payload, ok := buildLinkSpec(m)
	if !ok {
		WriteStderrLine("EmptyInput: session id must not be empty")
		return 1
	}
	return executeJSON("POST", route, payload, func(value any) bool {
		shaped, ok := transformEdgesResponse(value)
		return ok && writeJSONLine(shaped)
	})
}
