export const harnessOrder = ["claude", "grok", "pi", "antigravity", "opencode"] as const

export type HarnessId = (typeof harnessOrder)[number]

export const harnessNames: Readonly<Record<HarnessId, string>> = {
  claude: "Claude Code",
  grok: "Grok Build",
  pi: "Pi",
  antigravity: "Antigravity",
  opencode: "OpenCode",
}

export const Sprite = () => (
  <svg className="sprite" width="0" height="0" aria-hidden="true">
    <symbol id="claude" viewBox="0 0 24 24">
      <path
        fillRule="evenodd"
        d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z"
      />
    </symbol>
    <symbol id="grok" viewBox="0 0 24 24">
      <path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815" />
    </symbol>
    <symbol id="pi" viewBox="100 100 600 600">
      <path
        fillRule="evenodd"
        d="M165.29 165.29H517.36V400H400V517.36H282.65V634.72H165.29ZM282.65 282.65V400H400V282.65ZM517.36 400H634.72V634.72H517.36Z"
      />
    </symbol>
    <symbol id="opencode" viewBox="0 0 24 24">
      <path fillRule="evenodd" d="M16 6H8v12h8V6zm4 16H4V2h16v20z" />
    </symbol>
    <symbol id="antigravity" viewBox="0 0 24 24">
      <path d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z" />
    </symbol>
    <symbol id="mac" viewBox="0 0 24 24">
      <rect x="3" y="4" width="18" height="12" rx="2.5" />
      <path d="M8.5 20h7M12 16v4" />
    </symbol>
    <symbol id="box" viewBox="0 0 24 24">
      <rect x="3.5" y="4" width="17" height="7" rx="2" />
      <rect x="3.5" y="13" width="17" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </symbol>
    <symbol id="send" viewBox="0 0 24 24">
      <path d="M12 19V5M6 11l6-6 6 6" />
    </symbol>
    <symbol id="open" viewBox="0 0 24 24">
      <path d="m6 9 6 6 6-6" />
    </symbol>
  </svg>
)

export const HarnessTile = ({ who, size }: { readonly who: HarnessId; readonly size?: string }) => (
  <span className="tile" data-who={who} style={size ? { "--s": size } : undefined}>
    <svg aria-hidden="true">
      <use href={`#${who}`} />
    </svg>
  </span>
)

export const WorkingStatus = () => (
  <em className="working">
    <svg className="dots" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="2" cy="2" r="1" />
      <circle cx="6" cy="2" r="1" />
      <circle cx="10" cy="2" r="1" />
      <circle cx="2" cy="6" r="1" />
      <circle cx="6" cy="6" r="1" />
      <circle cx="10" cy="6" r="1" />
      <circle cx="2" cy="10" r="1" />
      <circle cx="6" cy="10" r="1" />
      <circle cx="10" cy="10" r="1" />
    </svg>
    Working
  </em>
)

export const SendIcon = () => (
  <span className="send">
    <svg className="icon" aria-hidden="true">
      <use href="#send" />
    </svg>
  </span>
)

const controlLabels = {
  new: "Play",
  playing: "Pause",
  paused: "Play",
  done: "Play again",
} as const

export const SceneControl = ({
  hydrated,
  state,
  onClick,
}: {
  readonly hydrated: boolean
  readonly state: "new" | "playing" | "paused" | "done"
  readonly onClick: () => void
}) => (
  <button type="button" className="button ghost control" onClick={onClick}>
    {hydrated ? (
      <>
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path d={state === "playing" ? "M2 1h3.5v12H2zM8.5 1H12v12H8.5z" : "M2 1l11 6-11 6z"} />
        </svg>
        {controlLabels[state]}
      </>
    ) : null}
  </button>
)
