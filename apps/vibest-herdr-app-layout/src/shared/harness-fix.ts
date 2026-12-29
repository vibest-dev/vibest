import type { VibestHarness } from "@vibest/state/vibest-model"
import { hc, notify, openOverlay, run } from "herdr"

export const fixCommand = (harness: VibestHarness): string => harness.fix!.join(" ")

export const runFix = (harness: VibestHarness): void => {
  run("tab.new", { name: fixCommand(harness), argv: [...harness.fix!] })
}

export const runFixAbovePopup = async (harness: VibestHarness): Promise<void> => {
  try {
    const started = await hc(["run", "--bg", "--rm", "--no-parent", "--no-notify", "--json", "--", ...harness.fix!])

    if (started.code !== 0) throw new Error(started.stderr)

    const { address: terminal }: { readonly address: string } = JSON.parse(started.stdout)

    openOverlay({
      kind: "dialog",
      modal: true,
      width: 640,
      height: 360,
      layout: {
        type: "column",
        background: "background",
        children: [
          {
            type: "block",
            size: { px: 40 },
            content: { mod: "vibest-first-start", props: { terminalTitle: fixCommand(harness) } },
          },
          { type: "block", content: { terminal } },
        ],
      },
    })
  } catch {
    notify({ title: "Couldn't open a terminal", level: "error" })
  }
}
