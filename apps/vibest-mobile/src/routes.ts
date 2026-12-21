export const projectHref = (environmentId: string, projectId: string) => `/project/${environmentId}/${projectId}`

export const agentHref = (environmentId: string, projectId: string, sessionId: string) =>
  `/agent/${environmentId}/${projectId}/${sessionId}`

export const issueHref = (environmentId: string, projectId: string, issueId: string) =>
  `/issue/${environmentId}/${projectId}/${issueId}`

export const automationHref = (environmentId: string, automationId: string) =>
  `/automations/${environmentId}/${automationId}`
