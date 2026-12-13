import { Context, Effect, Option, Predicate, Schema, SchemaAST, SchemaGetter } from "effect"

export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export const RequestId = Schema.NonEmptyString.check(Schema.isMaxLength(256)).annotate({
  identifier: "RequestId",
  description: "An idempotency key chosen by the caller: a second request with the same key is not queued again.",
})

const GENERATED = "_[0-9a-f]{12}[0-9A-Za-z]{14}"

export const generatedId = (prefix: string) => new RegExp(`^${prefix}${GENERATED}$`, "u")

const MACHINE_NAME = "(?!\\.\\.?(?:/|$))[A-Za-z0-9._-]+"

export const MachineNamePattern = new RegExp(`^${MACHINE_NAME}$`, "u")

export const ProjectId = Schema.String.check(Schema.isPattern(generatedId("prj")))

export type ProjectId = typeof ProjectId.Type

export const SESSION_REFERENCE = "sessionReference"

export const SESSION_BOUND_BY = "sessionBoundBy"

export type SessionEditFn = (id: string) => string

export const SessionEdit = Context.Reference<SessionEditFn>("vibest/SessionEdit", {
  defaultValue: () => (id) => id,
})

const editString = SchemaGetter.transformEffect((value: string) =>
  Effect.gen(function* () {
    const edit = yield* SessionEdit

    return edit(value)
  }),
)

export const sessionSlot = <S extends Schema.Codec<string>>(schema: S) =>
  schema
    .pipe(
      Schema.decode({
        decode: editString,
        encode: SchemaGetter.passthrough(),
      }),
    )
    .annotate({ [SESSION_REFERENCE]: true })

export const boundSession =
  (machineField: string) =>
  <S extends Schema.Top>(schema: S) =>
    schema.annotate({ [SESSION_REFERENCE]: true, [SESSION_BOUND_BY]: machineField })

const decodeJsonObject = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json))

export const whenUnbound =
  (sessionField: string, ...boundFields: ReadonlyArray<string>) =>
  <Fields extends Schema.Struct.Fields>(schema: Schema.Struct<Fields>) =>
    Object.assign(
      schema.pipe(
        Schema.decode({
          decode: SchemaGetter.transformEffect((value: Schema.Struct.Type<Fields>) =>
            Effect.gen(function* () {
              const record = decodeJsonObject(value)

              if (Option.isNone(record)) return value

              if (
                boundFields.some((field) => {
                  const text = record.value[field]

                  return Predicate.isString(text) && text !== ""
                })
              )
                return value

              const id = record.value[sessionField]

              if (!Predicate.isString(id)) return value
              const edit = yield* SessionEdit
              const next = edit(id)

              if (next === id) return value

              return { ...value, [sessionField]: next }
            }),
          ),
          encode: SchemaGetter.passthrough(),
        }),
      ),
      { fields: schema.fields },
    )

export const SessionId = sessionSlot(
  Schema.String.check(Schema.isPattern(new RegExp(`^(?:${MACHINE_NAME}/)?ses${GENERATED}$`, "u"))),
)

export type SessionId = typeof SessionId.Type

export const SessionReference = sessionSlot(
  Schema.String.check(Schema.isPattern(new RegExp(`^(?:${MACHINE_NAME}/)?ses_[0-9A-Za-z]{1,26}$`, "u"))),
)

export const MachineName = Schema.String.check(Schema.isPattern(MachineNamePattern))

export type MachineName = typeof MachineName.Type

export const SessionPrefix = /^ses_[0-9A-Za-z]{1,26}$/

export const address = (machine: string, id: string) => `${machine}/${id}`

export const parseAddress = (ref: string): { readonly machine?: string; readonly id: string } => {
  const at = ref.indexOf("/")

  return at <= 0 ? { id: ref } : { machine: ref.slice(0, at), id: ref.slice(at + 1) }
}

export const ProjectPrefix = /^prj_[0-9A-Za-z]{8,26}$/

export const sessionLabel = (session: { readonly id: string; readonly title: string }) =>
  session.title === "" ? session.id : `${session.id} (${session.title})`

export const entryLabel = (directory: string) => {
  const name = directory
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1)

  return name ? `Vibest/${name}` : "Vibest"
}

declare const crypto: { readonly randomUUID: () => string }

export const randomId = (): string => crypto.randomUUID()

const typeOf = (ast: SchemaAST.AST, expanding = new Set<SchemaAST.AST>()): SchemaAST.AST => {
  if (expanding.has(ast)) return ast
  const type = SchemaAST.toType(ast)

  if (!SchemaAST.isSuspend(type) || expanding.has(type)) return type
  expanding.add(type)

  return typeOf(type.thunk(), expanding)
}

export const isSessionReference = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  const node = typeOf(ast)

  if (seen.has(node)) return false
  seen.add(node)

  return (
    SchemaAST.resolveAt<boolean>(SESSION_REFERENCE)(node) === true ||
    SchemaAST.resolveAt<boolean>(SESSION_REFERENCE)(ast) === true ||
    (SchemaAST.isUnion(node) && node.types.some((type) => isSessionReference(type, seen)))
  )
}
