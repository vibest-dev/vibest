export interface CliField {
  readonly help?: string
  readonly name?: string
  readonly short?: string
  readonly stdin?: boolean
}

export interface Cli {
  readonly command: string
  readonly about: string
  readonly args?: ReadonlyArray<string>
  readonly fields?: Readonly<Record<string, string | CliField>>
  readonly hide?: ReadonlyArray<string>
  readonly output?: "titled" | "terminal"
}

export const cli = (spec: Cli) => ({ "x-cli": spec })

export const TEXT_HELP = "The text, or - to read it from stdin. Put -- before it when it starts with -"
export const SESSION_ID_HELP = "A session id (ses_…), or a unique prefix of one"
export const MACHINE_HELP = "Target a session on another machine (vibest machine ls)"
