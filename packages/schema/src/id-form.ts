const GENERATED = "_[0-9a-f]{12}[0-9A-Za-z]{14}"

const MACHINE_NAME = "(?!\\.\\.?(?:/|$))[A-Za-z0-9._-]+"

export const generatedBody = (prefix: string) => `${prefix}${GENERATED}`

export const generatedId = (prefix: string) => new RegExp(`^${generatedBody(prefix)}$`, "u")

export const qualified = (body: string) => new RegExp(`^(?:${MACHINE_NAME}/)?${body}$`, "u")

export const MachineNamePattern = new RegExp(`^${MACHINE_NAME}$`, "u")
