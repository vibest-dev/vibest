import path from "node:path"

import pkg from "../package.json" with { type: "json" }

export const directory = path.dirname(import.meta.dirname)
export const version = pkg.version
export const dist = path.join(directory, "dist")
export const binary = path.join(dist, "vibest")
export const daemon = path.join(dist, "vibestd")
export const harnesses = path.join(dist, "harnesses")
export const installSh = path.join(directory, "install.sh")
