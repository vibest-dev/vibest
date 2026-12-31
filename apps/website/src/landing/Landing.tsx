import { AskedSection } from "./AskedSection"
import { ChangeSection } from "./ChangeSection"
import { EndSection } from "./EndSection"
import { FirstSection } from "./FirstSection"
import { HoodSection } from "./HoodSection"
import { InsideSection } from "./InsideSection"
import { GetStarted } from "./Install"
import { WhereSection } from "./WhereSection"
import { WorkSection } from "./WorkSection"

export const Landing = () => (
  <main className="landing">
    <FirstSection />
    <ChangeSection />
    <WorkSection />
    <InsideSection />
    <HoodSection />
    <WhereSection />
    <AskedSection />
    <GetStarted />
    <EndSection />
  </main>
)
