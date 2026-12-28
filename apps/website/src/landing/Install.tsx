import { Fragment, useId, useState } from "react"

const lines = {
  curl: ["curl -fsSL https://github.com/", "vibest-dev/vibest/", "releases/latest/download/", "install.sh | sh"],
  npm: ["npm i -g @vibest/cli"],
  Bun: ["bun add -g @vibest/cli"],
} as const

const ways = ["curl", "npm", "Bun"] as const

export const Copy = ({ text }: { readonly text: string }) => {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <button type="button" className="copy" onClick={copy}>
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </button>
  )
}

export const Install = () => {
  const name = useId()
  const [way, setWay] = useState<keyof typeof lines>("curl")

  return (
    <div className="get">
      <div className="install">
        <div className="tabs" role="radiogroup" aria-label="Install with">
          {ways.map((each) => (
            <label key={each}>
              <input type="radio" name={name} checked={way === each} onChange={() => setWay(each)} />
              {each}
            </label>
          ))}
          <Copy text={lines[way].join("")} />
        </div>
        <code>
          {lines[way].map((part) => (
            <Fragment key={part}>
              <wbr />
              <span>{part}</span>
            </Fragment>
          ))}
        </code>
      </div>
      <p className="note">
        Then run <code>vibest</code> in your project folder. {way === "curl" && <a href="#path">Command not found?</a>}
      </p>
    </div>
  )
}
