import type { Attachment, StoredWords } from "@vibest/app-api/draft"
import { Option, Schema } from "effect"
import { File } from "expo-file-system"
import { useEffect, useRef } from "react"

import { readStored, writeStored } from "../storage"

const nameOf = (sessionId: string) => `draft-${sessionId}`

const filesNameOf = (sessionId: string) => `draft-files-${sessionId}`

const SavedFile = Schema.Struct({
  name: Schema.String,
  mediaType: Schema.String,
  url: Schema.String,
})

const decodeFiles = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(SavedFile)))

export const DRAFTS: StoredWords = {
  read: (sessionId) => readStored(nameOf(sessionId)) ?? "",
  write: (sessionId, text) => writeStored(nameOf(sessionId), text),
}

export const writeDraftFiles = (sessionId: string, files: readonly Attachment[]): void => {
  const kept = files.flatMap(({ name, mediaType, url }) => (url === null ? [] : [{ name, mediaType, url }]))

  writeStored(filesNameOf(sessionId), kept.length === 0 ? "" : JSON.stringify(kept))
}

export const readDraftFiles = async (sessionId: string): Promise<readonly Attachment[]> => {
  const saved = Option.getOrElse(decodeFiles(readStored(filesNameOf(sessionId))), () => [])

  if (saved.length === 0) return []

  const loaded = (
    await Promise.all(
      saved.map(async ({ name, mediaType, url }): Promise<readonly Attachment[]> => {
        try {
          const file = new File(url)

          if (!file.exists) return []

          return [{ name, mediaType, url, content: await file.bytes() }]
        } catch {
          return []
        }
      }),
    )
  ).flat()

  if (loaded.length !== saved.length) writeDraftFiles(sessionId, loaded)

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
      writeDraftFiles(sessionId, files)

      return
    }

    if (files.length > 0) {
      readyFor.current = sessionId
      writeDraftFiles(sessionId, files)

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
