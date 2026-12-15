import { Fragment } from "react"

import { harnessName, type Harness } from "./scene"

interface Agent {
  readonly name: string
  readonly harness: Harness
  readonly working: boolean
}

const agents: readonly Agent[] = [
  { name: "tidepool", harness: "claude", working: true },
  { name: "push-plan-kbpl", harness: "pi", working: false },
  { name: "push-build-wmab", harness: "claude", working: true },
  { name: "push-review-0kx1", harness: "opencode", working: true },
  { name: "alerts-page-yutj", harness: "grok", working: false },
  { name: "alerts-review-6suy", harness: "claude", working: false },
  { name: "map-tiles-s6yy", harness: "grok", working: true },
  { name: "station-markers-gn3y", harness: "agy", working: true },
  { name: "map-search-zfhu", harness: "pi", working: false },
  { name: "docs-q81t", harness: "pi", working: true },
  { name: "alerts-guide-2hcd", harness: "claude", working: true },
  { name: "api-reference-mm4e", harness: "agy", working: false },
]

const projects = ["tidepool", "harbor-api", "tide-tables"]

const transcript = [
  { text: "❯ Message from @General · Map tests (ses_daeac62f0ffekuDNyfV6H8OYJS)", kind: "msg" },
  { text: "  The station map works: tiles, markers, search, offline. 14 tests pass.", kind: "msg" },
  { text: "⏺ Three of seven teams reported: station map.", kind: "text" },
  { text: "❯ Message from @General · Docs (ses_daeac6787ffeL34vIzq6KR1XFF)", kind: "msg" },
  { text: "  Docs: 6 pages reviewed, links checked. Ready to merge.", kind: "msg" },
  { text: "⏺ Four of seven teams reported: docs.", kind: "text" },
  { text: "❯ Message from @General · Release check (ses_daeac85c8ffeqTF3jixo4alG54)", kind: "msg" },
  { text: "  Release 2.4.0 installs cleanly on a fresh machine.", kind: "msg" },
  {
    text: "⏺ All seven teams reported and reviewed. Ready to merge: push notices, alerts page, station map, docs, surge forecast, data import, release 2.4.0.",
    kind: "text",
  },
]

const tabs = ["1", "Push plan", "Push build", "Push review", "Alerts page", "Alerts review"]

const sidebar = [
  { title: "tidepool · 1", agent: "general · claude", working: true },
  { title: "tidepool · Push plan", agent: "general · pi", working: false },
  { title: "tidepool · Push build", agent: "general · claude", working: true },
  { title: "tidepool · Push review", agent: "general · opencode", working: true },
  { title: "tidepool · Alerts page", agent: "general · grok", working: false },
  { title: "tidepool · Map tiles", agent: "general · grok", working: true },
  { title: "tidepool · Station markers", agent: "general · agy", working: true },
]

const windows: readonly { title: string; harness: Harness; active?: boolean }[] = [
  { title: "Vibest/tidepool", harness: "claude", active: true },
  { title: "Push plan", harness: "pi" },
  { title: "Push build", harness: "claude" },
  { title: "Push review", harness: "opencode" },
  { title: "Alerts page", harness: "grok" },
  { title: "Alerts review", harness: "claude" },
  { title: "Map tiles", harness: "grok" },
  { title: "Station markers", harness: "agy" },
  { title: "Map search", harness: "pi" },
  { title: "Docs", harness: "pi" },
]

export const RuntimeWindows = () => (
  <div className="runtimes">
    <figure className="runtime runtime-app">
      <div className="app" aria-hidden="true">
        <div className="app-side">
          <div className="app-lights">
            <i />
            <i />
            <i />
          </div>
          <p className="app-heading">Projects</p>
          <ul>
            {projects.map((project, index) => (
              <li key={project} className={index === 0 ? "first" : undefined}>
                <span className="app-name">{project}</span>
              </li>
            ))}
          </ul>
          <p className="app-machine">This computer</p>
        </div>
        <div className="app-main">
          <div className="app-tabs">
            <span className="on">tidepool</span>
            <span>push-build-wmab</span>
            <span>docs-q81t</span>
          </div>
          <div className="screen claude-screen">
            <p className="banner">
              <span className="claude-logo">▐▛███▛█</span> <strong>Claude Code</strong>
            </p>
            {transcript.map((line, index) => (
              <p key={index} className={line.kind}>
                {line.text}
              </p>
            ))}
            <p className="prompt-box">❯</p>
            <p className="dim">⏸ manual mode on · ? for shortcuts</p>
          </div>
        </div>
        <div className="app-panel">
          <div className="app-tabs">
            <span>Overview</span>
            <span className="on">Agents</span>
            <span>Changes</span>
          </div>
          <ul>
            {agents.map((agent) => (
              <li key={agent.name}>
                <span className="app-name">{agent.name}</span>
                <span className="app-harness">{harnessName[agent.harness]}</span>
                <span className={agent.working ? "app-status working" : "app-status"}>
                  {agent.working ? "Working" : "Idle"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <figcaption>
        <strong>herdr-app on herdr-core.</strong> Projects on the left; every agent of the project sits in the Agents
        panel on the right, with its harness and its state. Click one to step in and type.
      </figcaption>
    </figure>

    <figure className="runtime runtime-tui">
      <div className="tui" aria-hidden="true">
        <p className="tui-tabs">
          <span className="tui-spaces">spaces</span>
          {tabs.map((tab, index) => (
            <span key={tab} className={index === 0 ? "on" : undefined}>
              {tab}
            </span>
          ))}
          <span>+</span>
        </p>
        <div className="tui-body">
          <div className="tui-side">
            <p className="tui-head">
              <span>agents</span>
              <span>grouped</span>
            </p>
            {sidebar.map((item, index) => (
              <Fragment key={item.title}>
                <p className={index === 0 ? "tui-title on" : "tui-title"}>
                  <span className={item.working ? "working" : undefined}>o</span> {item.title}
                </p>
                <p className="tui-agent">{item.agent}</p>
              </Fragment>
            ))}
          </div>
          <div className="screen tui-screen">
            <p className="text">
              ⏺ Linked the teams that share work: push notices with the alerts page and the surge forecast.
            </p>
            <p className="msg">❯ Message from @General · Alerts review (ses_daeac556cffeA1JdJdPIfbZcpc)</p>
            <p className="msg">The alerts page is reviewed and fixed. Ready to merge.</p>
            <p className="text">⏺ Two of seven teams reported: alerts page.</p>
            <p className="prompt-box">❯</p>
            <p className="dim">⏸ manual mode on · ? for shortcuts</p>
          </div>
        </div>
      </div>
      <figcaption>
        <strong>herdr.</strong> Every agent is a tab of the same workspace, and herdr's sidebar lists them with their
        state.
      </figcaption>
    </figure>

    <figure className="runtime runtime-rex">
      <div className="rex" aria-hidden="true">
        <div className="rex-side">
          <div className="app-lights">
            <i />
            <i />
            <i />
          </div>
          <p className="rex-machine">This Mac</p>
          <p className="rex-session">tidepool</p>
          {windows.map((item) => (
            <p key={item.title} className={item.active ? "rex-window on" : "rex-window"}>
              {item.title}
            </p>
          ))}
        </div>
        <div className="rex-main">
          <p className="rex-title">
            <strong>Claude Code</strong> ~/src/tidepool
          </p>
          <div className="screen rex-screen">
            <p className="msg">❯ Message from @General · Map tests (ses_daeac62f0ffekuDNyfV6H8OYJS)</p>
            <p className="msg">The station map works: tiles, markers, search, offline. 14 tests pass.</p>
            <p className="text">⏺ Three of seven teams reported: station map.</p>
            <p className="prompt-box">❯</p>
          </div>
        </div>
      </div>
      <figcaption>
        <strong>Rex.</strong> Every agent is a window of the same Rex session, listed in its sidebar.
      </figcaption>
    </figure>
  </div>
)
