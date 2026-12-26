export interface CliField {
  readonly help?: string
  readonly name?: string
  readonly short?: string
  readonly stdin?: boolean
  readonly file?: boolean
  readonly integer?: boolean
  readonly nonEmpty?: boolean
  readonly default?: string | boolean | ReadonlyArray<string>
  readonly flag?: string
}

export interface Cli {
  readonly command: string
  readonly about: string
  readonly brief?: string
  readonly args?: ReadonlyArray<string>
  readonly fields?: Readonly<Record<string, string | CliField>>
  readonly hide?: ReadonlyArray<string>
  readonly output?: "terminal" | "none" | "object" | "page"
  readonly aliases?: ReadonlyArray<string>
  readonly preflight?: boolean
  readonly repeat?: string
}

export const TEXT_HELP = "The text, or - to read it from stdin. Put -- before it when it starts with -"
export const SESSION_ID_HELP = "A session id (ses_…), or a unique prefix of one"
