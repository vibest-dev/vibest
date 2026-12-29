import { Fragment, useEffect, useId, useRef, useState } from "react"

type CopyStatus = "Copy" | "Copied" | "Selected"

const curlParts = ["https://github.com/", "vibest-dev/vibest/", "releases/latest/download/", "install.sh | sh"] as const

const installWays = [
  { id: "curl", label: "curl", text: `curl -fsSL ${curlParts.join("")}` },
  { id: "npm", label: "npm", text: "npm i -g @vibest/cli" },
  { id: "Bun", label: "Bun", text: "bun add -g @vibest/cli" },
] as const

type InstallWayId = (typeof installWays)[number]["id"]

const shellPaths = [
  ["zsh", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.zshrc"],
  ["bash on Linux", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.bashrc"],
  ["bash on macOS", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.bash_profile"],
  ["fish", 'fish_add_path "$HOME/.local/bin"'],
] as const

const useCopyAction = () => {
  const [status, setStatus] = useState<CopyStatus>("Copy")
  const codeRef = useRef<HTMLElement>(null)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current)
    },
    [],
  )

  const copy = async (fallbackText: string) => {
    const text = codeRef.current?.textContent ?? fallbackText
    let word: CopyStatus = "Copied"

    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const selection = window.getSelection()

      if (selection && codeRef.current) selection.selectAllChildren(codeRef.current)

      if (!document.execCommand("copy")) word = "Selected"
    }

    setStatus(word)

    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current)

    timerRef.current = window.setTimeout(() => {
      setStatus("Copy")
      timerRef.current = undefined
    }, 1600)
  }

  return { status, codeRef, copy }
}

const CommandText = ({ way }: { readonly way: InstallWayId }) => {
  if (way === "curl") {
    return (
      <>
        {"curl -fsSL "}
        {curlParts.map((part, index) => (
          <Fragment key={part}>
            {index > 0 && <wbr />}
            <span>{part}</span>
          </Fragment>
        ))}
      </>
    )
  }

  const found = installWays.find((item) => item.id === way)

  return <>{found?.text ?? ""}</>
}

export const InstallLine = ({ way = "curl" }: { readonly way?: InstallWayId }) => {
  const { status, codeRef, copy } = useCopyAction()
  const fallback = installWays.find((item) => item.id === way)?.text ?? installWays[0].text

  return (
    <div className="line">
      <code ref={codeRef}>
        <CommandText way={way} />
      </code>
      <button
        type="button"
        className={status === "Copy" ? "button copy" : "button copy done"}
        onClick={() => copy(fallback)}
      >
        <span aria-live="polite">{status}</span>
      </button>
    </div>
  )
}

const agentInstallPrompt =
  "Read https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md and follow it to install Vibest on this machine. Then tell me how to start using it."

export const AgentInstallLine = () => {
  const { status, codeRef, copy } = useCopyAction()

  return (
    <div className="line tall">
      <code ref={codeRef}>
        {"Read "}
        <span>https://raw.githubusercontent.com/</span>
        <wbr />
        <span>vibest-dev/vibest/main/docs/</span>
        <wbr />
        <span>install-with-an-agent.md</span>
        {" and follow it to install Vibest on this machine. Then tell me how to start using it."}
      </code>
      <button
        type="button"
        className={status === "Copy" ? "button copy" : "button copy done"}
        onClick={() => copy(agentInstallPrompt)}
      >
        <span aria-live="polite">{status}</span>
      </button>
    </div>
  )
}

export const GetStarted = () => {
  const groupName = useId()
  const [way, setWay] = useState<InstallWayId>("curl")

  return (
    <section className="band get" id="install">
      <h2>Get started</h2>
      <div>
        <fieldset className="ways" aria-label="Install with">
          {installWays.map((item) => (
            <label key={item.id}>
              <input
                type="radio"
                name={groupName}
                value={item.id}
                checked={way === item.id}
                onChange={() => setWay(item.id)}
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        <InstallLine way={way} />
        <details>
          <summary>
            If your terminal does not find <code>vibest</code> afterwards, paste the line for your shell and open a new
            terminal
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
        <div className="before">
          <p>
            Then run <code>vibest</code> in your project folder. Vibest is in public beta for macOS and Linux.
          </p>
          <p>
            Agents run shell commands without asking you first, and there is no sandbox: pick a folder where you would
            let an agent work alone.
          </p>
        </div>
      </div>
    </section>
  )
}
