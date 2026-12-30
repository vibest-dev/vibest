import type { Attachment, StoredWords } from "@vibest/app-api/draft"
import { Option, Schema } from "effect"
import { File, Paths } from "expo-file-system"
import { useEffect, useRef } from "react"

import { readStored, writeStored } from "../storage"

const nameOf = (sessionId: string) => `draft-${sessionId}`

const filesNameOf = (sessionId: string) => `draft-files-${sessionId}`

const COPY_PREFIX = "draft-copy-"

const SavedFile = Schema.Struct({
  name: Schema.String,
  mediaType: Schema.String,
  url: Schema.String,
  owned: Schema.optionalKey(Schema.Boolean),
})

type SavedFile = typeof SavedFile.Type

const decodeFiles = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(SavedFile)))

const readSaved = (sessionId: string): readonly SavedFile[] =>
  Option.getOrElse(decodeFiles(readStored(filesNameOf(sessionId))), () => [])

const fileExists = (url: string): boolean => {
  try {
    return new File(url).exists
  } catch {
    return false
  }
}

const deleteFile = (url: string): void => {
  try {
    const file = new File(url)

    if (file.exists) file.delete()
  } catch {
    return
  }
}

const copyName = (sessionId: string, name: string): string => {
  const safe = name.replace(/[^\w.-]+/g, "_")

  return `${COPY_PREFIX}${sessionId}-${Date.now()}-${Math.random().toString(36).slice(2)}-${safe}`
}

const copies = new WeakMap<Attachment, string>()

const ownedUrls = new Set<string>()

const writes = new Map<string, Promise<void>>()

const serialize = (sessionId: string, work: () => Promise<void>): Promise<void> => {
  const next = (writes.get(sessionId) ?? Promise.resolve()).then(work, work)

  writes.set(sessionId, next)

  return next
}

const saveOne = async (
  sessionId: string,
  file: Attachment,
  previousOwned: ReadonlySet<string>,
): Promise<SavedFile | null> => {
  const owned = file.url !== null && (previousOwned.has(file.url) || ownedUrls.has(file.url))

  if (file.url !== null && (!owned || fileExists(file.url)))
    return owned
      ? { name: file.name, mediaType: file.mediaType, url: file.url, owned: true }
      : { name: file.name, mediaType: file.mediaType, url: file.url }

  const reused = copies.get(file)

  if (reused !== undefined && fileExists(reused))
    return { name: file.name, mediaType: file.mediaType, url: reused, owned: true }

  try {
    const copy = new File(Paths.document, copyName(sessionId, file.name))

    await copy.write(file.content)
    copies.set(file, copy.uri)
    ownedUrls.add(copy.uri)

    return { name: file.name, mediaType: file.mediaType, url: copy.uri, owned: true }
  } catch {
    return null
  }
}

export const DRAFTS: StoredWords = {
  read: (sessionId) => readStored(nameOf(sessionId)) ?? "",
  write: (sessionId, text) => writeStored(nameOf(sessionId), text),
}

export const writeDraftFiles = (sessionId: string, files: readonly Attachment[]): Promise<void> =>
  serialize(sessionId, async () => {
    const previous = readSaved(sessionId)

    const previousOwned = new Set(previous.flatMap(({ url, owned }) => (owned === true ? [url] : [])))

    const saved = (await Promise.all(files.map((file) => saveOne(sessionId, file, previousOwned)))).flatMap((each) =>
      each === null ? [] : [each],
    )

    writeStored(filesNameOf(sessionId), saved.length === 0 ? "" : JSON.stringify(saved))

    const kept = new Set(saved.map(({ url }) => url))

    for (const url of previousOwned) if (!kept.has(url)) deleteFile(url)
  })

export const readDraftFiles = async (sessionId: string): Promise<readonly Attachment[]> => {
  await (writes.get(sessionId) ?? Promise.resolve())

  const saved = readSaved(sessionId)

  if (saved.length === 0) return []

  const loaded = (
    await Promise.all(
      saved.map(async ({ name, mediaType, url, owned }): Promise<readonly Attachment[]> => {
        try {
          const file = new File(url)

          if (!file.exists) return []

          if (owned === true) ownedUrls.add(url)

          return [{ name, mediaType, url, content: await file.bytes() }]
        } catch {
          return []
        }
      }),
    )
  ).flat()

  if (loaded.length !== saved.length) await writeDraftFiles(sessionId, loaded)

  return loaded
}

export const useDraftFiles = (
  sessionId: string,
  files: readonly Attachment[],
  attach: (files: readonly Attachment[]) => void,
): void => {
  const attachRef = useRef(attach)

  attachRef.current = attach

  const readyFor = useRef<string | null>(null)

  useEffect(() => {
    if (readyFor.current === sessionId) {
      void writeDraftFiles(sessionId, files)

      return
    }

    if (files.length > 0) {
      readyFor.current = sessionId
      void writeDraftFiles(sessionId, files)

      return
    }

    let cancelled = false

    void readDraftFiles(sessionId).then((loaded) => {
      if (cancelled) return
      readyFor.current = sessionId

      if (loaded.length > 0) attachRef.current(loaded)
    })

    return () => {
      cancelled = true
    }
  }, [sessionId, files])
}
