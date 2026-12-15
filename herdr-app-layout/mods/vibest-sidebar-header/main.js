// src/mods/vibest-sidebar-header/index.ts
import { h_flex } from "gpui-base";
import { View } from "gpui-kit";
import { run } from "herdr";

// src/shared/icon-button.ts
import { div, svg } from "gpui-kit";

// src/shared/tokens.ts
var RADIUS = 8;

// src/shared/icon-button.ts
var BUTTON = 24;
var ICON = 16;
var icon = (name) => name.endsWith(".svg") ? name : `mods/workspace-chrome/${name}.svg`;
var iconButton = (t, id, name, action, { size = BUTTON, on = false } = {}) => div().id(id).size(size).flex_none().flex().items_center().justify_center().rounded(RADIUS).when(on, (el) => el.bg(t.selected)).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
  cx.stop_propagation();
  action(cx);
}).child(svg(icon(name)).size(ICON));

// src/shared/live-layout.ts
import { layout, window } from "herdr";
var lightsShown = () => {
  const w = window();
  return w?.platform === "macos" && !w.fullscreen;
};

// src/shared/metrics.ts
var INSET = 8;
var EDGE = 6;
var CARD_BORDER = 1;
var BAR_TOP = EDGE + CARD_BORDER + EDGE;
var PANE_INSET = 4;
var ROW_X = 8;
var ROW_Y = 4;
var PANE_TEXT_X = PANE_INSET + ROW_X;
var PANE_TEXT_Y = PANE_INSET + ROW_Y;
var LIGHTS_INSET = 76 - EDGE;

// src/shared/theme-colors.ts
import { theme } from "herdr";
var THEME_COLORS = [
  "background",
  "surface",
  "canvas",
  "chrome",
  "popover",
  "raised",
  "hover",
  "selected",
  "border",
  "input",
  "foreground",
  "muted",
  "dim",
  "accent",
  "accent_foreground",
  "solid",
  "solid_foreground",
  "selection",
  "working",
  "blocked",
  "done",
  "idle",
  "unknown",
  "ansi0",
  "ansi1",
  "ansi2",
  "ansi3",
  "ansi4",
  "ansi5",
  "ansi6",
  "ansi7",
  "ansi8",
  "ansi9",
  "ansi10",
  "ansi11",
  "ansi12",
  "ansi13",
  "ansi14",
  "ansi15"
];
var isTheme = (colors) => THEME_COLORS.every((key) => colors[key] !== undefined);
var isColor = (value) => value.startsWith("#");
var themeColors = () => {
  const colors = {};
  for (const [key, value] of Object.entries(theme())) {
    if (isColor(value))
      colors[key] = value;
  }
  for (const key of THEME_COLORS)
    colors[key] ??= colors["foreground"] ?? "#808080";
  if (!isTheme(colors))
    throw new Error("unreachable: every theme color was filled");
  return colors;
};

// src/mods/vibest-sidebar-header/index.ts
var header = (t) => {
  return h_flex().size_full().pl(lightsShown() ? LIGHTS_INSET : INSET).pr(16).pt(BAR_TOP).items_center().bg(t.chrome).child(iconButton(t, "toggle-sidebar", "mods/vibest-sidebar-header/panel-left-close.svg", () => run("layout.toggle", { id: "sidebar" }), { size: 28 }));
};

class SidebarHeader extends View {
  render() {
    return header(themeColors());
  }
}
export {
  SidebarHeader as default
};
