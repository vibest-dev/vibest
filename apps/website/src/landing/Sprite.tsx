import { useId } from "react"

export const harnessOrder = ["claude", "grok", "pi", "antigravity", "opencode"] as const

export type HarnessId = (typeof harnessOrder)[number]

export const harnessNames: Readonly<Record<HarnessId, string>> = {
  claude: "Claude Code",
  grok: "Grok Build",
  pi: "Pi",
  antigravity: "Antigravity",
  opencode: "OpenCode",
}

const grokPath =
  "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815"

const antigravitySilhouette =
  "M175.277 181.636C185.19 189.071 200.06 184.115 186.429 170.484C145.536 130.83 154.211 21.7824 103.404 21.7824C52.598 21.7824 61.2723 130.83 20.3794 170.484C5.50927 185.354 21.6186 189.071 31.532 181.636C69.9465 155.614 67.4682 109.764 103.404 109.764C139.341 109.764 136.862 155.614 175.277 181.636Z"

export const Sprite = () => (
  <svg className="sprite" width="0" height="0" aria-hidden="true">
    <symbol id="claude" viewBox="0 0 24 24">
      <path
        fillRule="evenodd"
        d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z"
      />
    </symbol>
    <symbol id="grok" viewBox="0 0 24 24">
      <path d={grokPath} />
    </symbol>
    <symbol id="pi" viewBox="100 100 600 600">
      <path
        fillRule="evenodd"
        d="M165.29 165.29H517.36V400H400V517.36H282.65V634.72H165.29ZM282.65 282.65V400H400V282.65ZM517.36 400H634.72V634.72H517.36Z"
      />
    </symbol>
    <symbol id="pi-maker" viewBox="0 0 560 560">
      <path
        fill="#FFFFFF"
        fillRule="evenodd"
        d="M0 0H420V280H280V420H140V560H0ZM140 140V280H280V140ZM420 280H560V560H420Z"
      />
    </symbol>
    <symbol id="opencode" viewBox="0 0 24 24">
      <path fillRule="evenodd" d="M16 6H8v12h8V6zm4 16H4V2h16v20z" />
    </symbol>
    <symbol id="opencode-maker" viewBox="0 0 300 300">
      <g transform="translate(30, 0)">
        <path d="M180 240H60V120H180V240Z" fill="#4B4B4B" />
        <path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" fill="#EEEEEE" />
      </g>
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

const AntigravityMakerSvg = ({ className }: { readonly className?: string }) => {
  const uid = useId().replaceAll(":", "")
  const maskId = `ag_m_${uid}`
  const f = (n: number) => `ag_f${n}_${uid}`

  return (
    <svg className={className} viewBox="0 0 207 207" fill="none" aria-hidden="true">
      <path d={antigravitySilhouette} fill="white" />
      <mask id={maskId} style={{ maskType: "alpha" }} maskUnits="userSpaceOnUse" x="14" y="21" width="178" height="165">
        <path d={antigravitySilhouette} fill="white" />
      </mask>
      <g mask={`url(#${maskId})`}>
        <g filter={`url(#${f(0)})`}>
          <ellipse
            cx="48.4073"
            cy="56.9522"
            rx="48.4073"
            ry="56.9522"
            transform="matrix(-0.112784 0.99362 -0.99362 -0.112781 125.451 -50.4012)"
            fill="#FFE432"
          />
        </g>
        <g filter={`url(#${f(1)})`}>
          <ellipse
            cx="189.699"
            cy="57.2113"
            rx="62.6685"
            ry="64.0462"
            transform="rotate(76.9243 189.699 57.2113)"
            fill="#FC413D"
          />
        </g>
        <g filter={`url(#${f(2)})`}>
          <ellipse
            cx="3.91232"
            cy="71.109"
            rx="65.4966"
            ry="84.8483"
            transform="rotate(74.1257 3.91232 71.109)"
            fill="#00B95C"
          />
        </g>
        <g filter={`url(#${f(4)})`}>
          <ellipse
            cx="8.56518"
            cy="73.714"
            rx="64.1966"
            ry="70.6746"
            transform="rotate(45.6065 8.56518 73.714)"
            fill="#00B95C"
          />
        </g>
        <g filter={`url(#${f(5)})`}>
          <ellipse
            cx="145.653"
            cy="205.274"
            rx="61.6425"
            ry="59.3594"
            transform="rotate(76.9243 145.653 205.274)"
            fill="#3186FF"
          />
        </g>
        <g filter={`url(#${f(6)})`}>
          <ellipse
            cx="71.3047"
            cy="75.2095"
            rx="71.3047"
            ry="75.2095"
            transform="matrix(-0.409539 0.912293 -0.912294 -0.409537 199.817 -49.6213)"
            fill="#FBBC04"
          />
        </g>
        <g filter={`url(#${f(7)})`}>
          <path
            d="M-9.81393 300.598C-48.8579 285.271 17.8672 159.164 34.4594 116.899C51.0516 74.6342 96.1536 52.7971 135.198 68.1246C174.242 83.4522 220.519 167.874 203.927 210.139C187.335 252.404 29.23 315.926 -9.81393 300.598Z"
            fill="#3186FF"
          />
        </g>
        <g filter={`url(#${f(8)})`}>
          <path
            d="M226.758 143.638C216.305 155.838 189.027 149.617 165.831 129.743C142.634 109.868 132.304 83.867 142.757 71.667C153.209 59.4669 180.487 65.6881 203.684 85.5624C226.88 105.437 237.211 131.438 226.758 143.638Z"
            fill="#749BFF"
          />
        </g>
        <g filter={`url(#${f(9)})`}>
          <ellipse
            cx="181.461"
            cy="33.1492"
            rx="93.9817"
            ry="58.4218"
            transform="rotate(34.0763 181.461 33.1492)"
            fill="#FC413D"
          />
        </g>
        <g filter={`url(#${f(10)})`}>
          <ellipse
            cx="34.6362"
            cy="45.4552"
            rx="50.3612"
            ry="29.2875"
            transform="rotate(112.516 34.6362 45.4552)"
            fill="#FFEE48"
          />
        </g>
      </g>
      <defs>
        <filter
          id={f(0)}
          x="-9.66333"
          y="-73.4677"
          width="146.133"
          height="129.483"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="8.10535" />
        </filter>
        <filter
          id={f(1)}
          x="47.3387"
          y="-83.9129"
          width="284.721"
          height="282.248"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="39.1851" />
        </filter>
        <filter
          id={f(2)}
          x="-146.284"
          y="-62.6694"
          width="300.391"
          height="267.557"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="33.3112" />
        </filter>
        <filter
          id={f(4)}
          x="-125.64"
          y="-60.3535"
          width="268.41"
          height="268.135"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="33.3112" />
        </filter>
        <filter
          id={f(5)}
          x="22.8499"
          y="80.4218"
          width="245.606"
          height="249.703"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="31.6554" />
        </filter>
        <filter
          id={f(6)}
          x="-29.9644"
          y="-144.74"
          width="263.932"
          height="258.738"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="28.6888" />
        </filter>
        <filter
          id={f(7)}
          x="-73.1258"
          y="11.985"
          width="331.76"
          height="342.19"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="25.6203" />
        </filter>
        <filter
          id={f(8)}
          x="92.8269"
          y="19.5709"
          width="183.861"
          height="176.163"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="22.9254" />
        </filter>
        <filter
          id={f(9)}
          x="58.2661"
          y="-77.0932"
          width="246.39"
          height="220.485"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="19.3633" />
        </filter>
        <filter
          id={f(10)}
          x="-46.5224"
          y="-50.3416"
          width="162.317"
          height="191.594"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="23.9654" />
        </filter>
      </defs>
    </svg>
  )
}

export const MakerMark = ({ who }: { readonly who: HarnessId }) => {
  switch (who) {
    case "claude":
      return (
        <svg className="m-64" viewBox="0 0 24 24" aria-hidden="true">
          <g fill="#FFFFFF">
            <rect x="4.487" y="15" width="1.513" height="5" />
            <rect x="7.488" y="15" width="1.513" height="5" />
            <rect x="15" y="15" width="1.513" height="5" />
            <rect x="18" y="15" width="1.513" height="5" />
            <rect x="0" y="10.949" width="4.5" height="3.102" />
            <rect x="19.5" y="10.949" width="4.5" height="3.102" />
            <rect x="3" y="5" width="17.998" height="12.079" />
          </g>
          <g className="eyes" fill="#D97757">
            <rect x="6" y="8.102" width="1.488" height="2.847" />
            <rect x="16.51" y="8.102" width="1.488" height="2.847" />
          </g>
        </svg>
      )
    case "grok":
      return (
        <svg className="m-62" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#FFFFFF" d={grokPath} />
        </svg>
      )
    case "pi":
      return (
        <svg className="m-54" viewBox="0 0 560 560" aria-hidden="true">
          <path fill="#FFFFFF" fillRule="evenodd" d="M0 0H420V280H280V420H140V560H0ZM140 140V280H280V140Z" />
          <path className="foot" fill="#FFFFFF" d="M420 280H560V560H420Z" />
        </svg>
      )
    case "antigravity":
      return <AntigravityMakerSvg className="m-74" />
    case "opencode":
      return (
        <svg className="m-58" viewBox="0 0 300 300" fill="none" aria-hidden="true">
          <g transform="translate(30, 0)">
            <path className="shutter" d="M180 240H60V120H180V240Z" fill="#4B4B4B" />
            <path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" fill="#EEEEEE" />
          </g>
        </svg>
      )
  }
}

const renderMakerTileMark = (who: HarnessId) => {
  switch (who) {
    case "antigravity":
      return <AntigravityMakerSvg />
    case "pi":
      return (
        <svg viewBox="0 0 560 560" aria-hidden="true">
          <use href="#pi-maker" />
        </svg>
      )
    case "opencode":
      return (
        <svg viewBox="0 0 300 300" aria-hidden="true">
          <use href="#opencode-maker" />
        </svg>
      )
    case "claude":
    case "grok":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <use href={`#${who}`} />
        </svg>
      )
  }
}

export const MakerTile = ({ who }: { readonly who: HarnessId }) => (
  <span className="tile" data-who={who}>
    {renderMakerTileMark(who)}
  </span>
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
