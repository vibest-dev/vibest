export interface Case<Input, Answer> {
  readonly rule: string
  readonly call: string
  readonly input: Input
  readonly answer: Answer
}

export const answers =
  <Input, Answer>(call: string, answer: (input: Input) => Answer) =>
  (rule: string, input: Input): Case<Input, Answer> => ({ rule, call, input, answer: answer(input) })
