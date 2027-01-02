import { cn } from "@vibest/ui/lib/utils"
import * as React from "react"

import { ACTION_ICONS, type ActionIcon, HARNESSES, thingForFile, THINGS, type ThingId } from "../icons.ts"

export const TILE_XS = 15
export const TILE_SM = 20
export const TILE_LG = 40

export type TileSize = typeof TILE_XS | typeof TILE_SM | typeof TILE_LG

const HEIGHT_RATIO = 0.8
const GLYPH_RATIO = 0.55
const LETTERS_RATIO = 0.425
const TILE_SHEEN = "linear-gradient(rgb(255 255 255 / 26%), rgb(0 0 0 / 6%))"
const BLACK_CARDS = new Set(["#000000", "#1c1d21"])
const TURNS_LIGHT = "dark:!bg-[#ebe9e7] dark:!text-black"

const tileClassName =
  "relative inline-flex shrink-0 select-none items-center justify-center rounded-[20%/25%] shadow-[0_0_0_0.5px_rgb(0_0_0/22%),0_1px_2px_rgb(0_0_0/26%)] after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0.5px_0_rgb(255_255_255/60%),inset_0_0_0_0.5px_rgb(255_255_255/14%)] dark:shadow-[0_0_0_0.5px_rgb(0_0_0/60%),0_1px_2px_rgb(0_0_0/50%)] dark:after:shadow-[inset_0_0.5px_0_rgb(255_255_255/42%),inset_0_0_0_0.5px_rgb(255_255_255/8%)]"

const tileStyle = (size: TileSize, tile: string, ink: string): React.CSSProperties => ({
  width: size,
  height: size * HEIGHT_RATIO,
  backgroundColor: tile,
  backgroundImage: TILE_SHEEN,
  color: ink,
})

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

export interface IconProps extends Omit<React.ComponentProps<"svg">, "children" | "dangerouslySetInnerHTML" | "name"> {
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
      dangerouslySetInnerHTML={{ __html: ACTION_ICONS[name] }}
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

export function IconSlot({ children }: { readonly children: React.ReactNode }): React.ReactElement {
  return <span className="flex size-4 shrink-0 items-center justify-center">{children}</span>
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
  const glyph = full ? size * HEIGHT_RATIO : Math.round(size * GLYPH_RATIO)
  const markup = React.useMemo(() => scopeMasks(thing.svg, uid), [thing.svg, uid])

  return (
    <span
      aria-hidden="true"
      className={cn(tileClassName, BLACK_CARDS.has(thing.tile) && TURNS_LIGHT, className)}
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
