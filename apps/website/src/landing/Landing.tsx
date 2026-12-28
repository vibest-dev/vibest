import { useEffect, useRef, useState } from "react"

import { Icon, Sprite } from "./icons"
import { Install } from "./Install"
import { Mark } from "./Mark"
import herdrAgents from "./media/herdr-agents.webp"
import herdrApp from "./media/herdr-app.webp"
import herdrTalk from "./media/herdr-talk.webp"
import { Choose, Keep, Limit, Machines, Talk } from "./Scenes"
import { Ways } from "./Ways"

const repository = "https://github.com/vibest-dev/vibest"
const film = "https://x.com/oxwen11/status/2137437957623836967"

const lists = [
  {
    title: "What you gain",
    rows: [
      { id: "talk", icon: "layers", name: "Talk to one agent", coming: false },
      { id: "choose", icon: "settings", name: "Choose for each job", coming: false },
      { id: "keep", icon: "file-text", name: "Keep what you know", coming: false },
      { id: "limit", icon: "refresh", name: "Go on after a limit", coming: false },
      { id: "machines", icon: "server", name: "Use other machines", coming: false },
    ],
  },
  {
    title: "Where you use it",
    rows: [
      { id: "terminal", icon: "terminal", name: "Terminal", coming: false },
      { id: "herdr", icon: "layers", name: "Herdr app", coming: false },
      { id: "desktop", icon: "monitor", name: "Mac", coming: true },
      { id: "phone", icon: "phone", name: "Phone", coming: true },
    ],
  },
] as const

const First = () => (
  <section>
    <div className="lead">
      <h1>
        Run projects,
        <br />
        not sessions.
      </h1>
      <div>
        <p>
          Vibest lets Claude Code, Grok Build, Pi, Antigravity and OpenCode work on one project together. You talk to
          one, it starts the others, and they write to each other.
        </p>
        <Install />
        <div className="links">
          <a href={repository}>Read the code on GitHub</a>
          <a href={film} target="_blank" aria-label="Watch the film, 2:24, on X. Opens in a new tab.">
            <Icon name="play" />
            Watch the film, 2:24
          </a>
        </div>
        <p className="note">
          Public beta for macOS and Linux. <a href="#before">Read this before you start</a>
        </p>
      </div>
    </div>
    <div className="where" aria-hidden="true">
      <span>Your projects</span>
      <span>The agent you talk to</span>
      <span>The agents it started</span>
    </div>
    <picture className="shot">
      <source media="(max-width: 760px)" srcSet={herdrTalk} />
      <img
        src={herdrApp}
        width="2048"
        height="1366"
        fetchPriority="high"
        alt="Vibest in the Herdr app. Your projects are on the left. In the middle you ask why the checkout takes five seconds, and the agent answers with a plan for eight agents. On the right are those eight agents, each with its issue, its branch and its state."
      />
    </picture>
    <div className="shot narrow">
      <img
        src={herdrAgents}
        width="830"
        height="1110"
        loading="lazy"
        alt="The eight agents it started, each with its issue, its branch and its state."
      />
    </div>
  </section>
)

const useHere = () => {
  const panes = useRef<HTMLDivElement>(null)
  const [here, setHere] = useState("")

  useEffect(() => {
    const look = () => {
      const all = Array.from(panes.current?.children ?? [], (pane) => ({
        id: pane.id,
        top: pane.getBoundingClientRect().top,
      }))

      const ended = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
      const last = ended ? all.at(-1) : all.findLast((pane) => pane.top <= window.innerHeight * 0.2)
      const row = all.filter((pane) => pane.top === last?.top)

      setHere(row.map((pane) => pane.id).join(" "))
    }

    look()
    window.addEventListener("scroll", look, { passive: true })
    window.addEventListener("resize", look)

    return () => {
      window.removeEventListener("scroll", look)
      window.removeEventListener("resize", look)
    }
  }, [])

  return { panes, here }
}

export const Landing = () => {
  const { panes, here } = useHere()

  return (
    <div className="landing">
      <Sprite />
      <main>
        <First />
        <div className="app">
          <nav className="side" aria-label="On this page">
            {lists.map((list) => (
              <div key={list.title}>
                <h2>{list.title}</h2>
                <ol>
                  {list.rows.map((row) => (
                    <li key={row.id}>
                      <a href={`#${row.id}`} aria-current={here.split(" ").includes(row.id) ? "true" : undefined}>
                        <Icon name={row.icon} />
                        <span>{row.name}</span>
                        {row.coming && <small>Coming</small>}
                      </a>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </nav>
          <div className="panes" ref={panes}>
            <Talk />
            <Choose />
            <Keep />
            <Limit />
            <Machines />
            <Ways />
          </div>
        </div>
        <section className="end" id="before">
          <div>
            <h2>Agents come and go. The project stays.</h2>
            <Install />
            <p className="risk">
              You need one of the five coding agents, installed and signed in. Agents run shell commands without asking
              you first, and there is no sandbox: pick a folder where you would let an agent work alone. Vibest is in
              public beta.
            </p>
          </div>
          <Mark />
        </section>
      </main>
      <footer>
        <span>Vibest is open source under Apache 2.0.</span>
        <a href="/getting-started">Docs</a>
        <a href={`${repository}/releases`}>Releases</a>
        <a href={repository}>GitHub</a>
      </footer>
    </div>
  )
}
