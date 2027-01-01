import fs from "node:fs/promises"

import { Effect, Layer } from "effect"

import { SocketHost } from "./socket-path.js"

const isDirectory = (dir: string) =>
  Effect.promise(() =>
    fs.stat(dir).then(
      (info) => info.isDirectory(),
      () => false,
    ),
  )

export const layerSocketHost = Layer.sync(SocketHost, () => ({
  uid: process.getuid?.(),
  isDirectory,
}))
