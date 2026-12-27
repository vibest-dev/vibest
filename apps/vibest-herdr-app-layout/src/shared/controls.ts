import { Button, Tab } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { controlName } from "./control-name.ts"

const GPUI_LINE_HEIGHT = (1 + Math.sqrt(5)) / 2

export const button = (id: string, ...name: Parameters<typeof controlName>): Element =>
  Button.new(id)
    .accessibility_label(controlName(...name))
    .justify_start()
    .line_height(GPUI_LINE_HEIGHT)

export const tabItem = (id: string, name: string, selected: boolean): Element =>
  Tab.new(id).accessibility_label(name).selected(selected).justify_start().line_height(GPUI_LINE_HEIGHT)

export const readable = (id: string, text: string, name = text): Element =>
  button(id, name).role("label").tab_stop(false).items_stretch().child(text)

export const oneLine = (text: string): Element => div().min_w(0).truncate().child(text)

export const readableLine = (id: string, text: string, name = text): Element =>
  button(id, name).role("label").tab_stop(false).min_w(0).child(oneLine(text))
