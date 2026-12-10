package cli

import "github.com/spf13/cobra"

type Matches struct {
	Command *Command
	Path    []string
	values  map[string][]string
	root    *cobra.Command
}

func (m *Matches) Value(id string) (string, bool) {
	values := m.values[id]
	if len(values) == 0 {
		return "", false
	}
	return values[0], true
}

func (m *Matches) Values(id string) []string {
	return m.values[id]
}

func (m *Matches) Flag(id string) bool {
	value, _ := m.Value(id)
	return value == "true"
}
