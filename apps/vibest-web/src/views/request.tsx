import { useChoices } from "@vibest/app-api/requests"
import type { Request } from "@vibest/schema/request"
import { Button, ChatMarkdown, CodeBlock, Inline, Input, Stack, Text, Tile } from "@vibest/ui"
import { useState } from "react"

interface AskedProps<Asked> {
  readonly asked: Asked
  readonly disabled: boolean
  readonly onAnswer: (answer: Request.Answer) => void
}

type Choosable = Extract<Request.Asked, { readonly options: unknown }>

type Questioned = Extract<Request.Asked, { readonly type: "question" }>

function Choice({ asked, disabled, onAnswer }: AskedProps<Choosable>) {
  const [text, setText] = useState("")
  const words = text.trim()

  return (
    <>
      {asked.type === "plan" ? (
        <ChatMarkdown source={asked.plan} />
      ) : (
        <>
          <Inline gap="sm">
            <Text weight="medium">{asked.toolName}</Text>
            {asked.title === asked.detail ? null : (
              <Text mono size="xs" tone="muted" truncate>
                {asked.title}
              </Text>
            )}
          </Inline>
          <CodeBlock>{asked.detail}</CodeBlock>
          {asked.facts.map((fact) => (
            <Text key={fact} size="sm" weight="medium">
              {fact}
            </Text>
          ))}
        </>
      )}
      <Input
        aria-label="What to do instead"
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        placeholder="With a no: what to do instead"
        size="sm"
        value={text}
      />
      <Inline gap="xs" wrap>
        {asked.options.map(({ optionId, label, effect }) => (
          <Button
            disabled={disabled}
            key={optionId}
            onClick={() =>
              onAnswer({ type: "option", optionId, ...(effect === "deny" && words !== "" && { text: words }) })
            }
            size="sm"
            variant={effect === "allow" ? "default" : "outline"}
          >
            {label}
          </Button>
        ))}
      </Inline>
    </>
  )
}

function Questions({ asked: { questions }, disabled, onAnswer }: AskedProps<Questioned>) {
  const { answers, choices, complete, pick, write } = useChoices(questions)

  return (
    <>
      {questions.map(({ question, options }, n) => (
        <Stack gap="xs" key={n}>
          <Text weight="medium">{question}</Text>
          {options.map(({ label, description }) => {
            const chosen = answers[n]!.labels.includes(label)

            return (
              <Inline gap="sm" key={label}>
                <Button
                  aria-pressed={chosen}
                  disabled={disabled}
                  onClick={() => pick(n, label)}
                  size="sm"
                  variant={chosen ? "default" : "outline"}
                >
                  {label}
                </Button>
                {description === undefined ? null : (
                  <Text size="xs" tone="muted">
                    {description}
                  </Text>
                )}
              </Inline>
            )
          })}
          <Input
            aria-label={`Your own answer: ${question}`}
            disabled={disabled}
            onChange={(event) => write(n, event.target.value)}
            placeholder="Your own answer"
            size="sm"
            value={answers[n]!.own}
          />
        </Stack>
      ))}
      <Inline>
        <Button disabled={disabled || !complete} onClick={() => onAnswer({ type: "choices", choices })} size="sm">
          Answer
        </Button>
      </Inline>
    </>
  )
}

export function RequestCard({ asked, ...props }: AskedProps<Request.Asked>) {
  return (
    <Tile aria-label="Waiting for your answer" role="group">
      <Stack gap="sm">
        {asked.type === "question" ? <Questions asked={asked} {...props} /> : <Choice asked={asked} {...props} />}
      </Stack>
    </Tile>
  )
}
