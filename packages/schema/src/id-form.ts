const GENERATED = "_[0-9a-f]{12}[0-9A-Za-z]{14}"

export const generatedBody = (prefix: string) => `${prefix}${GENERATED}`

export const generatedId = (prefix: string) => new RegExp(`^${generatedBody(prefix)}$`, "u")

export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
