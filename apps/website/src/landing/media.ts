import desktopDark from "./media/desktop-dark.webp"
import desktopLight from "./media/desktop-light.webp"
import herdrAgents from "./media/herdr-agents.webp"
import herdrApp from "./media/herdr-app.webp"

export const productMedia = {
  herdr: {
    desktop: herdrApp,
    desktopWidth: 2048,
    desktopHeight: 1366,
    mobile: herdrAgents,
    mobileWidth: 830,
    mobileHeight: 1110,
    alt: "Vibest in the Herdr app. Your projects are on the left. In the middle you ask why the checkout takes five seconds, and the agent answers with a plan for eight agents. On the right are those eight agents, each with its issue, its branch and its state.",
  },
  desktop: {
    light: desktopLight,
    dark: desktopDark,
    width: 1446,
    height: 468,
    alt: "The desktop client. The project shop with an agent at work on the left, and a conversation in which you answered where the delivery day should show.",
  },
} as const
