import { useRef } from "react"

import { harnessName, type Harness } from "./scene"
import { useMotion } from "./use-motion"

interface Member {
  readonly id: string
  readonly title: string
  readonly harness: Harness
  readonly x: number
  readonly y: number
}

interface Team {
  readonly id: string
  readonly height: number
  readonly name: string
  readonly text: string
  readonly members: readonly Member[]
  readonly links: readonly (readonly [string, string])[]
  readonly arrows: boolean
}

const teams: readonly Team[] = [
  {
    id: "pipeline",
    height: 200,
    name: "Pipeline",
    text: "Linked as a chain, one way: plan to build, build to review. Each stage can message the next one and the agent that started it, so work moves forward in order.",
    members: [
      { id: "plan", title: "Push plan", harness: "pi", x: 98, y: 100 },
      { id: "build", title: "Push build", harness: "claude", x: 320, y: 100 },
      { id: "review", title: "Push review", harness: "opencode", x: 542, y: 100 },
    ],
    links: [
      ["plan", "build"],
      ["build", "review"],
    ],
    arrows: true,
  },
  {
    id: "pair",
    height: 200,
    name: "Pair",
    text: "Two agents on different harnesses, linked both ways. One writes, the other checks, and the work goes back and forth until it is right.",
    members: [
      { id: "page", title: "Alerts page", harness: "grok", x: 130, y: 100 },
      { id: "check", title: "Alerts review", harness: "claude", x: 510, y: 100 },
    ],
    links: [["page", "check"]],
    arrows: false,
  },
  {
    id: "swarm",
    height: 360,
    name: "Swarm",
    text: "Every one linked to every other. Peers settle the details among themselves; nothing passes through the agent you talk to.",
    members: [
      { id: "tiles", title: "Map tiles", harness: "grok", x: 320, y: 44 },
      { id: "markers", title: "Station markers", harness: "agy", x: 538, y: 140 },
      { id: "search", title: "Map search", harness: "pi", x: 456, y: 312 },
      { id: "offline", title: "Offline map", harness: "opencode", x: 184, y: 312 },
      { id: "tests", title: "Map tests", harness: "claude", x: 102, y: 140 },
    ],
    links: [
      ["tiles", "markers"],
      ["tiles", "search"],
      ["tiles", "offline"],
      ["tiles", "tests"],
      ["markers", "search"],
      ["markers", "offline"],
      ["markers", "tests"],
      ["search", "offline"],
      ["search", "tests"],
      ["offline", "tests"],
    ],
    arrows: false,
  },
  {
    id: "hub",
    height: 360,
    name: "Hub",
    text: "An agent that starts its own helpers. Each helper is linked to the agent that started it, takes its part from there and reports back there.",
    members: [
      { id: "docs", title: "Docs", harness: "pi", x: 320, y: 180 },
      { id: "guide", title: "Alerts guide", harness: "claude", x: 102, y: 44 },
      { id: "reference", title: "API reference", harness: "agy", x: 538, y: 44 },
      { id: "setup", title: "Push setup", harness: "opencode", x: 102, y: 316 },
      { id: "quiet", title: "Quiet hours", harness: "grok", x: 538, y: 316 },
    ],
    links: [
      ["docs", "guide"],
      ["docs", "reference"],
      ["docs", "setup"],
      ["docs", "quiet"],
    ],
    arrows: false,
  },
]

const half = { w: 92, h: 34 }

const member = (team: Team, id: string) => team.members.find((candidate) => candidate.id === id)!

const line = (team: Team, link: readonly [string, string]) => {
  const a = member(team, link[0])
  const b = member(team, link[1])
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const ux = (b.x - a.x) / length
  const uy = (b.y - a.y) / length

  const reach = (dx: number, dy: number) =>
    Math.min(half.w / Math.max(Math.abs(dx), 0.001), half.h / Math.max(Math.abs(dy), 0.001)) + 6

  return `M${a.x + ux * reach(ux, uy)} ${a.y + uy * reach(ux, uy)} L${b.x - ux * reach(ux, uy)} ${b.y - uy * reach(ux, uy)}`
}

const swarmPulses = [
  { link: 0, back: false, begin: 0 },
  { link: 7, back: true, begin: 0.5 },
  { link: 2, back: false, begin: 1.1 },
  { link: 6, back: true, begin: 1.6 },
  { link: 4, back: false, begin: 2.2 },
  { link: 9, back: false, begin: 2.7 },
]

const Pulses = ({ team }: { readonly team: Team }) => {
  if (team.id === "pipeline")
    return (
      <>
        <circle className="pulse" r="5" opacity="0">
          <animateMotion
            id="pipe-a"
            path={line(team, team.links[0]!)}
            dur="1.4s"
            begin="0.4s; pipe-b.end + 1.2s"
            fill="freeze"
          />
          <set attributeName="opacity" to="1" begin="pipe-a.begin" end="pipe-a.end" />
        </circle>
        <circle className="pulse" r="5" opacity="0">
          <animateMotion
            id="pipe-b"
            path={line(team, team.links[1]!)}
            dur="1.4s"
            begin="pipe-a.end + 0.5s"
            fill="freeze"
          />
          <set attributeName="opacity" to="1" begin="pipe-b.begin" end="pipe-b.end" />
        </circle>
      </>
    )

  if (team.id === "pair")
    return (
      <>
        <circle className="pulse" r="5" opacity="0">
          <animateMotion id="pair-a" path={line(team, team.links[0]!)} dur="1.6s" begin="0.4s; pair-b.end + 0.6s" />
          <set attributeName="opacity" to="1" begin="pair-a.begin" end="pair-a.end" />
        </circle>
        <circle className="pulse" r="5" opacity="0">
          <animateMotion
            id="pair-b"
            path={line(team, team.links[0]!)}
            dur="1.6s"
            begin="pair-a.end + 0.6s"
            keyPoints="1;0"
            keyTimes="0;1"
            calcMode="linear"
          />
          <set attributeName="opacity" to="1" begin="pair-b.begin" end="pair-b.end" />
        </circle>
      </>
    )

  if (team.id === "swarm")
    return swarmPulses.map((pulse) => (
      <circle key={pulse.link} className="pulse" r="4.5">
        <animateMotion
          path={line(team, team.links[pulse.link]!)}
          dur="1.8s"
          begin={`-${pulse.begin}s`}
          repeatCount="indefinite"
          keyPoints={pulse.back ? "1;0" : "0;1"}
          keyTimes="0;1"
          calcMode="linear"
        />
      </circle>
    ))

  if (team.id === "hub")
    return (
      <>
        {team.links.map((link, index) => (
          <circle key={`out-${index}`} className="pulse" r="4.5" opacity="0">
            <animateMotion
              id={`hub-out-${index}`}
              path={line(team, link)}
              dur="1.3s"
              begin={index === 0 ? "0.4s; hub-back-0.end + 1s" : "hub-out-0.begin"}
            />
            <set attributeName="opacity" to="1" begin={`hub-out-${index}.begin`} end={`hub-out-${index}.end`} />
          </circle>
        ))}
        {team.links.map((link, index) => (
          <circle key={`back-${index}`} className="pulse" r="4.5" opacity="0">
            <animateMotion
              id={`hub-back-${index}`}
              path={line(team, link)}
              dur="1.3s"
              begin={`hub-out-0.end + ${0.8 + index * 0.35}s`}
              keyPoints="1;0"
              keyTimes="0;1"
              calcMode="linear"
            />
            <set attributeName="opacity" to="1" begin={`hub-back-${index}.begin`} end={`hub-back-${index}.end`} />
          </circle>
        ))}
      </>
    )

  return null
}

export const Teams = () => {
  const root = useRef<HTMLDivElement>(null)
  const moving = useMotion(root)

  return (
    <div ref={root} className="teams">
      {teams.map((team) => (
        <figure key={team.id} className={`team team-${team.id}`}>
          <svg
            viewBox={`0 0 640 ${team.height}`}
            role="img"
            aria-label={`${team.name}: ${team.members.map((item) => `${item.title} on ${harnessName[item.harness]}`).join(", ")}`}
          >
            {team.arrows && (
              <defs>
                <marker
                  id={`arrow-${team.id}`}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0 L10 5 L0 10 Z" className="arrow" />
                </marker>
              </defs>
            )}
            {team.links.map((link) => (
              <path
                key={link.join("-")}
                className="team-link"
                d={line(team, link)}
                markerEnd={team.arrows ? `url(#arrow-${team.id})` : undefined}
              />
            ))}
            {moving && <Pulses team={team} />}
            {team.members.map((item) => (
              <g key={item.id} className="node" transform={`translate(${item.x - half.w} ${item.y - half.h})`}>
                <rect width={half.w * 2} height={half.h * 2} rx="8" />
                <text className="node-title" x="16" y="29">
                  {item.title}
                </text>
                <text className="node-harness" x="16" y="50">
                  {harnessName[item.harness]}
                </text>
              </g>
            ))}
          </svg>
          <figcaption>
            <h3>{team.name}</h3>
            <p>{team.text}</p>
          </figcaption>
        </figure>
      ))}
    </div>
  )
}
