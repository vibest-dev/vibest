import { cn } from "@vibest/ui/lib/utils"
import * as React from "react"

import { ACTION_ICONS, type ActionIcon, HARNESSES, thingForFile, THINGS, type ThingId } from "../icons.ts"

export const TILE_XS = 14
export const TILE_SM = 18
export const TILE_LG = 36

export type TileSize = typeof TILE_XS | typeof TILE_SM | typeof TILE_LG

const GLYPH_RATIO = 0.6
const LETTERS_RATIO = 0.46
const TILE_SHEEN = "linear-gradient(rgb(255 255 255 / 14%), transparent)"

const tileClassName =
  "relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-[28%] after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-black/15 dark:after:ring-white/20"

const tileStyle = (size: TileSize, tile: string, ink: string): React.CSSProperties => ({
  width: size,
  height: size,
  backgroundColor: tile,
  backgroundImage: TILE_SHEEN,
  color: ink,
})

const innerSvg = (svg: string): string => {
  const openEnd = svg.indexOf(">")
  const closeStart = svg.lastIndexOf("</svg>")

  return openEnd >= 0 && closeStart > openEnd ? svg.slice(openEnd + 1, closeStart) : ""
}

const scopeMasks = (svg: string, uid: string): string =>
  svg.includes("mark-") ? svg.replaceAll('id="mark-', `id="m${uid}-`).replaceAll("url(#mark-", `url(#m${uid}-`) : svg

const HARNESS_LOOKUP = new Map<string, ThingId>(
  HARNESSES.flatMap((id) => {
    const thing = THINGS[id]
    const commands = "commands" in thing ? thing.commands : []

    return [id, ...commands].map((name) => [name.toLowerCase(), id] as const)
  }),
)

export const harnessThingId = (harness: string): ThingId => HARNESS_LOOKUP.get(harness.toLowerCase()) ?? "agent"

export interface IconProps extends Omit<React.ComponentProps<"svg">, "children" | "dangerouslySetInnerHTML"> {
  readonly name: ActionIcon
  readonly label?: string
}

export function Icon({ name, label, className, ...props }: IconProps): React.ReactElement {
  const named = label ?? props["aria-label"]

  return (
    <svg
      aria-hidden={named === undefined ? true : undefined}
      aria-label={label}
      className={className}
      dangerouslySetInnerHTML={{ __html: innerSvg(ACTION_ICONS[name]) }}
      data-icon={name}
      data-slot="icon"
      fill="none"
      role={label === undefined ? undefined : "img"}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={2.1}
      viewBox="0 0 24 24"
      {...props}
    />
  )
}

export function ThingTile({
  id,
  size = TILE_SM,
  className,
}: {
  readonly id: ThingId
  readonly size?: TileSize
  readonly className?: string
}): React.ReactElement {
  const uid = React.useId().replaceAll(":", "")
  const thing = THINGS[id]
  const full = "full" in thing && thing.full
  const glyph = full ? size : Math.round(size * GLYPH_RATIO)
  const markup = React.useMemo(() => scopeMasks(thing.svg, uid), [thing.svg, uid])

  return (
    <span
      aria-hidden="true"
      className={cn(tileClassName, className)}
      data-slot="thing-tile"
      data-thing={id}
      style={tileStyle(size, thing.tile, thing.ink)}
    >
      <span
        className="flex items-center justify-center [&>svg]:block [&>svg]:size-full"
        dangerouslySetInnerHTML={{ __html: markup }}
        style={{ width: glyph, height: glyph }}
      />
    </span>
  )
}

export function FileTile({
  path,
  size = TILE_SM,
  className,
}: {
  readonly path: string
  readonly size?: TileSize
  readonly className?: string
}): React.ReactElement {
  return <ThingTile className={className} id={thingForFile(path)} size={size} />
}

export function HarnessTile({
  harness,
  size = TILE_SM,
  className,
}: {
  readonly harness: string
  readonly size?: TileSize
  readonly className?: string
}): React.ReactElement {
  return <ThingTile className={className} id={harnessThingId(harness)} size={size} />
}

export function ProjectTile({
  mark,
  size = TILE_SM,
  className,
}: {
  readonly mark: { readonly color: string; readonly text: string }
  readonly size?: TileSize
  readonly className?: string
}): React.ReactElement {
  return (
    <span
      aria-hidden="true"
      className={cn(tileClassName, className)}
      data-slot="thing-tile"
      data-thing="project"
      style={tileStyle(size, mark.color, "#ffffff")}
    >
      <span
        className="font-semibold leading-none tracking-[-0.02em]"
        style={{ fontSize: Math.round(size * LETTERS_RATIO * 10) / 10 }}
      >
        {mark.text}
      </span>
    </span>
  )
}
