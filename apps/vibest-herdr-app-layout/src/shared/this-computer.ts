import { window } from "herdr"

export const thisComputer = (): string => (window()?.platform === "macos" ? "this Mac" : "this computer")
