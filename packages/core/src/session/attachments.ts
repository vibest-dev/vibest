import { Layout } from "@vibest/schema/layout"
import type { InboxRow } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path, type PlatformError } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { type Said, withoutItemId } from "../inbox/sql.ts"
import { splitAttachments, unwrapped, withAttachments } from "./replies.ts"
import { handoffOf } from "./system-prompt.ts"

export * as Attachments from "./attachments.ts"

export const FILES = "files"

export interface Attachment {
  readonly name: string
  readonly content: Uint8Array
}

interface Owner {
  readonly projectId: string
  readonly id: string
}

export interface Shown {
  readonly text: string
  readonly files: ReadonlyArray<{ readonly name: string; readonly size: number }>
}

export interface Interface {
  readonly add: (
    session: Owner,
    given: ReadonlyArray<Attachment>,
    messageId?: number,
  ) => Effect.Effect<ReadonlyArray<string>, PlatformError.PlatformError>
  readonly shown: (session: Owner, message: Pick<InboxRow, "id" | "sender" | "text">) => Effect.Effect<Shown>
  readonly read: (
    session: Owner,
    messageId: number,
    name: string,
  ) => Effect.Effect<Attachment, PlatformError.PlatformError>
  readonly remove: (session: Owner, messageId: number) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Attachments") {}

export const withFiles =
  ({ add }: Pick<Interface, "add">, session: Owner, files: ReadonlyArray<Attachment>) =>
  (text: string): Said =>
    files.length === 0
      ? text
      : (messageId) =>
          add(session, files, messageId).pipe(
            Effect.map((paths) => withAttachments(text, paths)),
            Effect.orDie,
          )

export const sentFile = (messageId: number, name: string, size: number): typeof T.FilePart.Type => ({
  type: "file",
  mediaType: T.mediaTypeOf(name),
  filename: name,
  url: "",
  providerMetadata: { vibest: { ref: `file:${messageId}/${name}`, size } },
})

export const saidIn = (
  { shown }: Pick<Interface, "shown">,
  session: Owner,
  row: Pick<InboxRow, "id" | "sender" | "text"> & { readonly handoff: boolean },
) =>
  Effect.map(shown(session, row.handoff ? { ...row, text: handoffOf(row.text) } : row), ({ text, files }) => ({
    text: withoutItemId(text),
    files,
  }))

const UNNAMED = new Set(["", ".", ".."])

const attachmentNames = (names: ReadonlyArray<string>) => {
  const taken = new Set<string>()

  return names.map((given) => {
    const name = UNNAMED.has(given) ? "file" : given.replace(/\p{Cc}/gu, "_")
    const dot = name.lastIndexOf(".")
    const stem = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ""
    let unique = name

    for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${stem}-${n}${extension}`
    taken.add(unique.toLowerCase())

    return unique
  })
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const layout = yield* Layout

    const folderOf = ({ projectId, id }: Owner, messageId?: number) =>
      path.join(layout.sessionFolder(projectId, id), FILES, ...(messageId === undefined ? [] : [String(messageId)]))

    return Service.of({
      add: Effect.fn("Attachments.add")(function* (session, given, messageId) {
        if (given.length === 0) return []
        const folder = folderOf(session, messageId)
        yield* fs.makeDirectory(folder, { recursive: true })
        const names = attachmentNames(given.map((file) => path.basename(file.name)))
        const files = names.map((name) => path.join(folder, name))
        yield* Effect.forEach(given, (file, i) => fs.writeFile(files[i]!, file.content), { discard: true })

        return files
      }),
      shown: Effect.fn("Attachments.shown")(function* (session, { id, sender, text }) {
        if (sender.type !== "user") return { text: unwrapped(text), files: [] }
        const said = splitAttachments(text, folderOf(session, id))

        const files = yield* Effect.forEach(said.files, (file) =>
          fs.stat(file).pipe(
            Effect.map(({ size }) => ({ name: path.basename(file), size: Number(size) })),
            Effect.orElseSucceed(() => ({ name: path.basename(file), size: 0 })),
          ),
        )

        return { text: said.text, files }
      }),
      read: Effect.fn("Attachments.read")((session, messageId, name) =>
        Effect.map(fs.readFile(path.join(folderOf(session, messageId), path.basename(name))), (content) => ({
          name,
          content,
        })),
      ),
      remove: Effect.fn("Attachments.remove")((session, messageId) =>
        fs.remove(folderOf(session, messageId), { recursive: true, force: true }).pipe(Effect.ignore),
      ),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.fileSystem, PlatformNode.path, PlatformNode.layout],
})
