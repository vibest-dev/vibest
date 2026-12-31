export const projectHref = (environmentId: string, projectId: string) => `/project/${environmentId}/${projectId}`

export const agentHref = (environmentId: string, projectId: string, sessionId: string) =>
  `/agent/${environmentId}/${projectId}/${sessionId}`

export const changesHref = (environmentId: string, sessionId: string) => `/changes/${environmentId}/${sessionId}`

export const issueHref = (environmentId: string, projectId: string, issueId: string) =>
  `/issue/${environmentId}/${projectId}/${issueId}`

export const automationHref = (environmentId: string, automationId: string) =>
  `/automations/${environmentId}/${automationId}`

export const askHref = (environmentId: string, projectId: string, attentionId: string) =>
  `/ask/${environmentId}/${projectId}/${attentionId}`

export const computerHref = (environmentId: string) => `/computer/${environmentId}`

export const newAgentHref = (
  place?: { readonly environmentId: string; readonly projectId: string },
  issueId?: string,
) => {
  if (place === undefined) return "/new"

  const on = issueId === undefined ? "" : `&issueId=${issueId}`

  return `/new?environmentId=${place.environmentId}&projectId=${place.projectId}${on}`
}

export const ATTENTION = "/attention"

export const SETTINGS = "/settings"

export const DEVICES = "/devices"

export const CONNECT = "/connect"
