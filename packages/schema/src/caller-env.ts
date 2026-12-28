export const HC_CALLER_ENV = ["HC_TERMINAL_ID", "HC_TERMINAL_SOCKET"] as const

export const HERDR_CALLER_ENV = ["HERDR_PANE_ID", "HERDR_SOCKET_PATH"] as const

export const REX_CALLER_ENV = ["REX_BLOCK"] as const

export const SESSION_ID_ENV = "VIBEST_SESSION_ID"

export const PROCESS_ID_ENV = "VIBEST_PROCESS_ID"

export const SECRETS_KEY_ENV = "VIBEST_SECRETS_KEY"

export const SESSION_ENV_KEYS = [SESSION_ID_ENV, PROCESS_ID_ENV, "VIBEST_BOT"] as const

export const CALLER_ENV_KEYS = [...HC_CALLER_ENV, ...HERDR_CALLER_ENV, ...REX_CALLER_ENV] as const
