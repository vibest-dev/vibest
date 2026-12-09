package cli

func harnessList(m *Matches) int {
	return executeGetJSONLineOn(m.Optional("machine"), "/api/harness", expectPage)
}

func agentList(m *Matches) int {
	return executeGetJSONLineOn(m.Optional("machine"), "/api/agent", expectPage)
}
