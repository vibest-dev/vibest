const line = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const

export type Harness = "claude" | "pi" | "grok" | "antigravity" | "opencode"

export const Icon = ({ name, className = "" }: { readonly name: string; readonly className?: string }) => (
  <svg className={`i ${className}`} aria-hidden="true">
    <use href={`#i-${name}`} />
  </svg>
)

export const Tile = ({ of }: { readonly of: Harness }) => (
  <span className={`t t-${of}`}>
    <Icon name={of} />
  </span>
)

export const Sprite = () => (
  <svg className="sprite" width="0" height="0" aria-hidden="true">
    <symbol id="i-claude" viewBox="0 0 24 24">
      <path
        d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z"
        fill="currentColor"
        fillRule="evenodd"
      />
    </symbol>
    <symbol id="i-grok" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd">
      <path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815" />
    </symbol>
    <symbol id="i-pi" viewBox="0 0 800 800">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d=" M165.29 165.29 H517.36 V400 H400 V517.36 H282.65 V634.72 H165.29 Z M282.65 282.65 V400 H400 V282.65 Z "
      />{" "}
      <path fill="currentColor" d="M517.36 400 H634.72 V634.72 H517.36 Z" />
    </symbol>
    <symbol id="i-opencode" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd">
      <path d="M16 6H8v12h8V6zm4 16H4V2h16v20z" />
    </symbol>
    <symbol id="i-antigravity" viewBox="0 0 24 24" fill="currentColor">
      <path d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z" />
    </symbol>
    <symbol id="i-st-done" viewBox="0 0 24 24" {...line}>
      <circle cx="12" cy="12" r="10" />
      <path d="m16 9-5.5 5.5L8 12" />
    </symbol>
    <symbol id="i-st-prog" viewBox="0 0 24 24" {...line}>
      <path d="M12 2v4" />
      <path d="m16.2 7.8 2.9-2.9" />
      <path d="M18 12h4" />
      <path d="m16.2 16.2 2.9 2.9" />
      <path d="M12 18v4" />
      <path d="m4.9 19.1 2.9-2.9" />
      <path d="M2 12h4" />
      <path d="m4.9 4.9 2.9 2.9" />
    </symbol>
    <symbol id="i-st-todo" viewBox="0 0 24 24" {...line}>
      <circle cx="12" cy="12" r="10" />
    </symbol>
    <symbol id="i-monitor" viewBox="0 0 24 24" {...line} strokeWidth={1.5}>
      <rect x="3" y="4" width="18" height="12" rx="2.5" />
      <path d="M8.5 20h7M12 16v4" />
    </symbol>
    <symbol id="i-server" viewBox="0 0 24 24" {...line} strokeWidth={1.5}>
      <rect x="3.5" y="4" width="17" height="7" rx="2" />
      <rect x="3.5" y="13" width="17" height="7" rx="2" />
    </symbol>
    <symbol id="i-file-text" viewBox="0 0 24 24" {...line}>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /> <path d="M14 2v4a2 2 0 0 0 2 2h4" />{" "}
      <path d="M10 9H8" /> <path d="M16 13H8" /> <path d="M16 17H8" />
    </symbol>
    <symbol id="i-terminal" viewBox="0 0 24 24" {...line}>
      <path d="M12 19h8" />
      <path d="m4 17 6-6-6-6" />
    </symbol>
    <symbol id="i-layers" viewBox="0 0 24 24" {...line}>
      <path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" />{" "}
      <path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" />{" "}
      <path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" />
    </symbol>
    <symbol id="i-settings" viewBox="0 0 24 24" {...line}>
      <path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />{" "}
      <circle cx="12" cy="12" r="3" />
    </symbol>
    <symbol id="i-refresh" viewBox="0 0 24 24" {...line}>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </symbol>
    <symbol id="i-play" viewBox="0 0 24 24">
      <path fill="currentColor" d="M8 5.5v13l10.5-6.5z" />
    </symbol>
    <symbol id="i-phone" viewBox="0 0 24 24" {...line}>
      <rect width="14" height="20" x="5" y="2" rx="2" />
      <path d="M12 18h.01" />
    </symbol>
  </svg>
)
