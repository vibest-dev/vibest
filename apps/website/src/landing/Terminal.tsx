import { useLayoutEffect, useRef, useState } from "react"

import { banners, footers, harnessName, type Pane, type Row } from "./scene"

export const Terminal = ({ pane, rows }: { readonly pane: Pane; readonly rows: readonly Row[] }) => {
  const screen = useRef<HTMLDivElement>(null)
  const lines = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)

  useLayoutEffect(() => {
    if (screen.current && lines.current) setFull(lines.current.offsetHeight > screen.current.clientHeight)
  })

  return (
    <div className={`term term-${pane.size} h-${pane.harness}`}>
      <div className="term-bar">
        <span className="term-title">{pane.title}</span>
        <span className="term-harness">{harnessName[pane.harness]}</span>
      </div>
      <div className="term-screen">
        <div ref={screen} className={full ? "term-rows full" : "term-rows"}>
          <div ref={lines} className="term-lines">
            {pane.size === "lead" && (
              <div className="term-banner">
                {banners[pane.harness].map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            )}
            {rows.map((row) => (
              <p key={row.text} className={row.kind} style={{ "--d": `${row.delay}s` }}>
                {row.text}
              </p>
            ))}
          </div>
        </div>
        {pane.size !== "tile" && <p className="term-foot">{footers[pane.harness]}</p>}
      </div>
    </div>
  )
}
