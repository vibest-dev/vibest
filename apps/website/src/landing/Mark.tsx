import { Icon } from "./icons"

const squares = [
  ["1/1", "pi", "antigravity", "-0.9s"],
  ["1/2", "opencode", "claude", "-11.7s"],
  ["1/5", "grok", "pi", "-4.5s"],
  ["1/6", "claude", "antigravity", "-0.9s"],
  ["2/1", "pi", "claude", "-5.4s"],
  ["2/2", "opencode", "antigravity", "-1.8s"],
  ["2/5", "opencode", "antigravity", "-9.9s"],
  ["2/6", "pi", "grok", "-7.2s"],
  ["3/2", "opencode", "claude", "-2.7s"],
  ["3/3", "pi", "claude", "-9.9s"],
  ["3/4", "opencode", "grok", "-14.4s"],
  ["3/5", "pi", "claude", "-1.8s"],
  ["4/2", "grok", "antigravity", "-7.2s"],
  ["4/3", "opencode", "pi", "-11.7s"],
  ["4/4", "claude", "antigravity", "-2.7s"],
  ["4/5", "grok", "opencode", "-0.0s"],
  ["5/3", "claude", "grok", "-15.3s"],
  ["5/4", "opencode", "pi", "-0.9s"],
] as const

export const Mark = () => (
  <div className="v" role="img" aria-label="The Vibest mark, made of 18 squares with an agent in each">
    {squares.map(([area, first, second, delay]) => (
      <i key={area} style={{ gridArea: area, "--d": delay }}>
        <Icon name={first} />
        <Icon name={second} />
      </i>
    ))}
  </div>
)
