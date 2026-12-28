import "react"

declare module "react" {
  interface CSSProperties {
    "--d"?: string
    "--n"?: number
  }
}
