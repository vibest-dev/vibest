import { Context, Effect, Option, Predicate, Schema, SchemaAST, SchemaGetter } from "effect"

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
