export interface GoEndpoint {
  readonly constName: string
  readonly id: string
  readonly method: string
  readonly path: string
  readonly sse: boolean
  response?: string
}

const routeName = (ep: GoEndpoint) => ep.constName.replace(/^Endpoint/, "Route")

export const endpointLines = (
  endpoints: ReadonlyArray<GoEndpoint>,
  answering = endpoints.filter((ep) => ep.response),
): ReadonlyArray<string> => [
  "type Endpoint struct {",
  "\tID     string",
  "\tMethod string",
  "\tPath   string",
  "\tSSE    bool",
  "\tJSON   bool",
  "}",
  "",
  ...endpoints.map(
    (ep) =>
      `var ${ep.constName} = Endpoint{ID: ${JSON.stringify(ep.id)}, Method: ${JSON.stringify(ep.method)}, Path: ${JSON.stringify(ep.path)}, SSE: ${ep.sse}, JSON: ${ep.response !== undefined}}`,
  ),
  "",
  "var AllEndpoints = []Endpoint{",
  ...endpoints.map((ep) => `\t${ep.constName},`),
  "}",
  "",
  "type Route[T any] struct{ Endpoint }",
  "",
  ...answering.map((ep) => `var ${routeName(ep)} = Route[${ep.response}]{${ep.constName}}`),
  "",
  "func (r Route[T]) Decode(data []byte) error {",
  "\tvar decoded T",
  "\tdecoder := json.NewDecoder(bytes.NewReader(data))",
  "\tdecoder.DisallowUnknownFields()",
  "\treturn decoder.Decode(&decoded)",
  "}",
  "",
  "func DecodeAnswer(id string, data []byte) (bool, error) {",
  "\tswitch id {",
  ...answering.flatMap((ep) => [`\tcase ${JSON.stringify(ep.id)}:`, `\t\treturn true, ${routeName(ep)}.Decode(data)`]),
  "\t}",
  "\treturn false, nil",
  "}",
]
