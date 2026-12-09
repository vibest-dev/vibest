export interface CliField {
  readonly help?: string
  readonly stdin?: boolean
  readonly integer?: boolean
  readonly nonEmpty?: boolean
  readonly default?: string | boolean | ReadonlyArray<string>
}

export interface Cli {
  readonly about: string
  readonly brief?: string
  readonly args?: ReadonlyArray<string>
  readonly fields?: Readonly<Record<string, string | CliField>>
  readonly hide?: ReadonlyArray<string>
  readonly output?: "terminal" | "array" | "object" | "page"
  readonly preflight?: boolean
}

export const kebab = (name: string): string => name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

export const cliCommand = (operationId: string): ReadonlyArray<string> => {
  const [resource = "", operation = ""] = operationId.split(".")

  return resource === "session" ? [kebab(operation)] : [resource, kebab(operation)]
}

export const TEXT_HELP = "The text, or - to read it from stdin. Put -- before it when it starts with -"
export const SESSION_ID_HELP = "A session id (ses_…), or a unique prefix of one"
