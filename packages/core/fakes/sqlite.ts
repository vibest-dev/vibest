import { SqliteClient } from "@effect/sql-sqlite-bun"
import { Layer } from "effect"

import { Bus } from "../src/bus.ts"
import { SQL_NAMES } from "../src/database/database.ts"
import { fakeRandom } from "./secure-random.ts"

export const memorySqlOnly = SqliteClient.layer({ filename: ":memory:", disableWAL: true, ...SQL_NAMES })

export const memorySqlite = Layer.merge(memorySqlOnly, fakeRandom)

export const memoryBus = Bus.layer.pipe(Layer.provide(memorySqlite))
