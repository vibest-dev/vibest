import fs from "node:fs"

export const manifest: {
  name: string
  files: ReadonlyArray<string>
  publishConfig: { exports: { ".": { import: string; types: string } } }
} = JSON.parse(fs.readFileSync("package.json", "utf8"))

if (manifest.name !== "@vibest/plugin" && manifest.name !== "@vibest/schema")
  throw new Error("Not a public library: " + manifest.name)

export const library = "dist/library"
export const inventory = "dist/library/files.json"

export const checkFile = (file: string) => {
  const output =
    manifest.name === "@vibest/plugin" ? /^public\/(?!adapter\.)[\w-]+\.(js|d\.ts)$/ : /^[\w-]+\.(js|d\.ts)$/

  if (!output.test(file)) throw new Error("Unexpected " + manifest.name + " build output: " + file)
}
