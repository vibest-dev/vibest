import "react"

declare module "react" {
  interface CSSProperties {
    "--c"?: string
    "--d"?: string
    "--m"?: number
    "--t"?: string
    "--x0"?: string
    "--x1"?: string
    "--y0"?: string
    "--y1"?: string
  }
}
