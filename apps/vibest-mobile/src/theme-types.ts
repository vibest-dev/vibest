import type { ColorValue, TextStyle } from "react-native"

import type { sizes } from "./type-sizes.ts"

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

export type TypeKind = keyof typeof sizes

export type TypeScale = Readonly<Record<TypeKind, TextStyle>>
