import { Layout } from "@vibest/schema/layout"
import type { InboxRow } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path, type PlatformError } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { splitAttachments, unwrapped } from "./replies.ts"

export * as Attachments from "./attachments.ts"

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
  ) => Effect.Effect<ReadonlyArray<string>, PlatformError.PlatformError>
  readonly shown: (session: Owner, message: Pick<InboxRow, "sender" | "text">) => Effect.Effect<Shown>
  readonly read: (session: Owner, name: string) => Effect.Effect<Attachment, PlatformError.PlatformError>
  readonly remove: (session: Owner, name: string) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Attachments") {}

const UNNAMED = new Set(["", ".", ".."])

const attachmentNames = (names: ReadonlyArray<string>) => {
  const taken = new Set<string>()

  return names.map((given) => {
    const name = UNNAMED.has(given) ? "file" : given.replace(/\p{Cc}/gu, "_")
    const dot = name.lastIndexOf(".")
    const stem = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ""
    let unique = name

    for (let n = 2; taken.has(unique); n++) unique = `${stem}-${n}${extension}`
    taken.add(unique)

    return unique
  })
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const layout = yield* Layout

    const folderOf = ({ projectId, id }: Owner) => path.join(layout.sessionFolder(projectId, id), "files")
    const placeOf = (session: Owner, name: string) => path.join(folderOf(session), path.basename(name))

    return Service.of({
      add: Effect.fn("Attachments.add")(function* (session, given) {
        if (given.length === 0) return []
        const folder = folderOf(session)
        yield* fs.makeDirectory(folder, { recursive: true })
        const kept = yield* fs.readDirectory(folder)
        const names = attachmentNames([...kept, ...given.map((file) => path.basename(file.name))]).slice(kept.length)
        const files = names.map((name) => path.join(folder, name))
        yield* Effect.forEach(given, (file, i) => fs.writeFile(files[i]!, file.content), { discard: true })

        return files
      }),
      shown: Effect.fn("Attachments.shown")(function* (session, { sender, text }) {
        if (sender.type !== "user") return { text: unwrapped(text), files: [] }
        const folder = folderOf(session)
        const said = splitAttachments(text)

        if (!said.files.every((file) => path.dirname(file) === folder)) return { text, files: [] }

        const files = yield* Effect.forEach(said.files, (file) =>
          fs.stat(file).pipe(
            Effect.map(({ size }) => ({ name: path.basename(file), size: Number(size) })),
            Effect.orElseSucceed(() => ({ name: path.basename(file), size: 0 })),
          ),
        )

        return { text: said.text, files }
      }),
      read: Effect.fn("Attachments.read")((session, name) =>
        Effect.map(fs.readFile(placeOf(session, name)), (content) => ({ name, content })),
      ),
      remove: Effect.fn("Attachments.remove")((session, name) =>
        fs.remove(placeOf(session, name), { force: true }).pipe(Effect.ignore),
      ),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.fileSystem, PlatformNode.path, PlatformNode.layout],
})
