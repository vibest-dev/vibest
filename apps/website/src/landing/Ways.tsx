import { harnessNames } from "./HarnessSprite"
import { AgentInstallLine } from "./Install"
import { productMedia } from "./media"
import { herdrColumnBlocks, needHarnesses } from "./v-data"

export const HerdrBand = () => (
  <section className="band herdr">
    <div className="lead">
      <h2>In the Herdr{"\u00a0"}app</h2>
      <p>
        If you use the <a href="https://herdr.dev">Herdr app</a>, Vibest adds its layout to it: your projects on the
        left, the conversation with your agent in the middle, and the agents it started and the project’s issues on the
        right.
      </p>
      <p>Open a project there and paste this into your coding agent:</p>
      <AgentInstallLine />
    </div>
    <div className="shot">
      <picture>
        <source
          media="(max-width:759px)"
          srcSet={productMedia.herdr.mobile}
          width={productMedia.herdr.mobileWidth}
          height={productMedia.herdr.mobileHeight}
        />
        <img
          src={productMedia.herdr.desktop}
          width={productMedia.herdr.desktopWidth}
          height={productMedia.herdr.desktopHeight}
          alt={productMedia.herdr.alt}
        />
      </picture>
      <div className="column" aria-hidden="true">
        {herdrColumnBlocks.map((block, index) => (
          <div key={`${block.who}-${index}`} className="block" data-who={block.who} data-state={block.state}>
            <svg aria-hidden="true">
              <use href={`#v-${block.who}`} />
            </svg>
            <i aria-hidden="true" />
          </div>
        ))}
      </div>
    </div>
  </section>
)

export const MacBand = () => (
  <section className="band mac on-black">
    <div className="lead">
      <h2>On your Mac</h2>
      <p className="soon">Coming</p>
      <p>A desktop client of its own, with the conversation, the agents and the issues in one window.</p>
    </div>
    <picture>
      <source media="(prefers-color-scheme:dark)" srcSet={productMedia.desktop.dark} />
      <img
        src={productMedia.desktop.light}
        width={productMedia.desktop.width}
        height={productMedia.desktop.height}
        alt={productMedia.desktop.alt}
      />
    </picture>
  </section>
)

export const NeedBand = () => (
  <section className="band need">
    <h2>You need one of the five coding agents, installed and signed in.</h2>
    <ul>
      {needHarnesses.map((who) => (
        <li key={who}>
          <div className="block" data-who={who} data-state="on">
            <svg aria-hidden="true">
              <use href={`#v-${who}`} />
            </svg>
            <span>{harnessNames[who]}</span>
            <i aria-hidden="true" />
          </div>
        </li>
      ))}
    </ul>
  </section>
)
