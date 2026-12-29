import { FirstBand } from "./FirstBand"
import { HarnessSprite } from "./HarnessSprite"
import { GetStarted } from "./Install"
import { EndBand, LimitBand, MachinesBand, NotesBand, TalkBand } from "./SceneBands"
import { HerdrBand, MacBand, NeedBand } from "./Ways"

export const Landing = () => (
  <main className="landing">
    <HarnessSprite />
    <FirstBand />
    <TalkBand />
    <LimitBand />
    <NotesBand />
    <HerdrBand />
    <MacBand />
    <MachinesBand />
    <NeedBand />
    <GetStarted />
    <EndBand />
  </main>
)
