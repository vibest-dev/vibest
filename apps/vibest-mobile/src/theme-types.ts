import type { ColorValue, TextStyle } from "react-native"

export interface Tone {
  readonly text: ColorValue
  readonly mark: ColorValue
  readonly fill: ColorValue
}

export interface Palette {
  readonly background: ColorValue
  readonly card: ColorValue
  readonly raised: ColorValue
  readonly foreground: ColorValue
  readonly mutedForeground: ColorValue
  readonly faint: ColorValue
  readonly separator: ColorValue
  readonly fill: ColorValue
  readonly pressed: ColorValue
  readonly bar: ColorValue
  readonly tint: ColorValue
  readonly onTint: ColorValue
  readonly tintFill: ColorValue
  readonly onTintFill: ColorValue
}

export type TypeKind =
  | "largeTitle"
  | "title"
  | "title3"
  | "headline"
  | "body"
  | "callout"
  | "subhead"
  | "footnote"
  | "caption"
  | "mono"

export type TypeScale = Readonly<
  Record<TypeKind, TextStyle & { readonly fontSize: number; readonly lineHeight: number }>
>
