import { Fragment, useEffect, useRef, useState, type ReactNode } from "react"

import { useHydrated } from "./scene"
import { HarnessTile, harnessNames, harnessOrder } from "./Sprite"

type CopyStatus = "Copy" | "Copied" | "Selected"

const curlParts = ["https://github.com/", "vibest-dev/vibest/", "releases/latest/download/", "install.sh | sh"] as const

const shellPaths = [
  ["zsh", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.zshrc"],
  ["bash on Linux", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.bashrc"],
  ["bash on macOS", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.bash_profile"],
  ["fish", 'fish_add_path "$HOME/.local/bin"'],
] as const

export const CurlCommand = () => (
  <>
    {"curl -fsSL "}
    {curlParts.map((part, index) => (
      <Fragment key={part}>
        {index > 0 ? <wbr /> : null}
        <span>{part}</span>
      </Fragment>
    ))}
  </>
)

export const CopyLine = ({
  children,
  className,
  variant = "outline",
}: {
  readonly children: ReactNode
  readonly className?: string
  readonly variant?: "solid" | "outline"
}) => {
  const hydrated = useHydrated()
  const [status, setStatus] = useState<CopyStatus>("Copy")
  const codeRef = useRef<HTMLElement>(null)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current)
    },
    [],
  )

  const copy = async () => {
    const code = codeRef.current

    if (!code) return

    let word: CopyStatus = "Copied"

    try {
      await navigator.clipboard.writeText(code.textContent ?? "")
    } catch {
      window.getSelection()?.selectAllChildren(code)

      if (!document.execCommand("copy")) word = "Selected"
    }

    setStatus(word)

    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current)

    timerRef.current = window.setTimeout(() => {
      setStatus("Copy")
      timerRef.current = undefined
    }, 1600)
  }

  return (
    <div className={className ? `line ${className}` : "line"}>
      <code ref={codeRef}>{children}</code>
      <button
        type="button"
        disabled={!hydrated}
        className={`button ${variant} copy${status === "Copy" ? "" : " done"}`}
        onClick={copy}
      >
        <span aria-live="polite">{status}</span>
      </button>
    </div>
  )
}

export const GetStarted = () => (
  <section className="wrap get" id="get-started">
    <div className="head split">
      <h2>Get started</h2>
      <div>
        <p>
          Vibest is in public beta for macOS and Linux. You need one of the five coding agents, installed and signed in.
        </p>
      </div>
    </div>
    <div className="need">
      <ul className="pane">
        {harnessOrder.map((who) => (
          <li key={who}>
            <HarnessTile who={who} size="36px" />
            {harnessNames[who]}
          </li>
        ))}
      </ul>
    </div>
    <ol>
      <li>
        <div>
          <h3>Install Vibest</h3>
        </div>
        <div>
          <fieldset className="ways" aria-label="How to install">
            <label>
              <input type="radio" name="way" value="curl" defaultChecked />
              curl
            </label>
            <label>
              <input type="radio" name="way" value="npm" />
              npm
            </label>
            <label>
              <input type="radio" name="way" value="bun" />
              Bun
            </label>
          </fieldset>
          <CopyLine className="curl" variant="solid">
            <CurlCommand />
          </CopyLine>
          <CopyLine className="npm" variant="solid">
            npm i -g @vibest/cli
          </CopyLine>
          <CopyLine className="bun" variant="solid">
            bun add -g @vibest/cli
          </CopyLine>
          <details className="path-help">
            <summary>
              If your terminal does not find <code>vibest</code> afterwards, paste the line for your shell and open a
              new terminal
            </summary>
            <dl>
              {shellPaths.map(([shell, line]) => (
                <Fragment key={shell}>
                  <dt>{shell}</dt>
                  <dd>
                    <code>{line}</code>
                  </dd>
                </Fragment>
              ))}
            </dl>
          </details>
          <p className="or">Or paste this into the coding agent you already use, also in the Herdr app:</p>
          <CopyLine variant="outline">
            {"Read "}
            <span>https://</span>
            <wbr />
            <span>raw.githubusercontent.com/</span>
            <wbr />
            <span>vibest-dev/vibest/main/docs/</span>
            <wbr />
            <span>install-with-an-agent.md</span>
            {" and follow it to install Vibest on this machine. Then tell me how to start using it."}
          </CopyLine>
        </div>
      </li>
      <li>
        <div>
          <h3>Open your project</h3>
          <p>
            Run this in the folder you want to work in. Agents run shell commands without asking you first, and there is
            no sandbox: pick a folder where you would let an agent work alone.
          </p>
        </div>
        <div>
          <CopyLine variant="outline">vibest</CopyLine>
        </div>
      </li>
      <li>
        <div>
          <h3>Say what you want</h3>
          <p>Here is a first task that changes nothing.</p>
        </div>
        <div>
          <CopyLine variant="outline">
            Use Vibest to start two agents that only read this project: one finds out how it is organised, the other how
            to get started with it. When both have reported back, give me a short summary.
          </CopyLine>
        </div>
      </li>
    </ol>
  </section>
)
