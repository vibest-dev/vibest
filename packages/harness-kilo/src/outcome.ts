import type { Message } from "./kilo.ts"

const ABORTED = "MessageAbortedError"

export interface Failed {
  readonly failure?: string
  readonly status?: number
  readonly interrupted?: true
}

export const failedBy = ({ name, data }: NonNullable<Message["info"]["error"]>): Failed =>
  name === ABORTED
    ? { interrupted: true }
    : { failure: data?.message ?? name, ...(data?.statusCode !== undefined && { status: data.statusCode }) }

export const outcomeOf = (messages: ReadonlyArray<Message>, first: string | undefined, errored: Failed | undefined) => {
  const from = messages.findIndex(({ info }) => info.id === first)
  const last = from < 0 ? undefined : messages.slice(from).findLast(({ info }) => info.role === "assistant")

  if (errored?.interrupted === true || last === undefined) return errored

  if (last.info.error !== undefined) return failedBy(last.info.error)

  return last.info.finish === undefined ? errored : undefined
}
