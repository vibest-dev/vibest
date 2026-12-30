# /// script
# dependencies = ["fonttools[woff]", "uharfbuzz"]
# ///
"""Draws the README pictures. Run: uv run make.py   (writes ../docs/images/*.svg)

One block is 100 units. A story is a list of (time, seconds, state) for each element; it is
written as CSS keyframes. The picture starts at START, in the middle of the story, so that the
first frame (and the only one for people who asked for less motion) is a complete picture.
"""
import io
import os
import pathlib
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

HERE = pathlib.Path(__file__).parent
OUT = pathlib.Path(os.environ.get("OUT_DIR", str(HERE.parent / "docs" / "images")))

THEMES = {
    "light": dict(
        ink="#0a0a0a",
        rest="#e4e7ea",
        rest_stroke="#000000",
        rest_stroke_op="0.10",
        restmark="#525860",
        place="#eceff2",
        paper="#ffffff",
        highlight="#f4d5c8",
        dark_stroke="#000000",
        dark_stroke_op="0.16",
        claude_stroke="#000000",
        claude_stroke_op="0.12",
        pip_stroke="#000000",
        pip_stroke_op="0.18",
    ),
    "dark": dict(
        ink="#f4f5f6",
        rest="#262b31",
        rest_stroke="#ffffff",
        rest_stroke_op="0.12",
        restmark="#8d9499",
        place="#1b2026",
        paper="#f4f5f6",
        highlight="#f4d5c8",
        dark_stroke="#ffffff",
        dark_stroke_op="0.24",
        claude_stroke="#ffffff",
        claude_stroke_op="0.16",
        pip_stroke="#000000",
        pip_stroke_op="0.22",
    ),
}

TILE_BG = dict(claude="#D97757", grok="#000000", pi="#000000", opencode="#000000")

CLAUDE_PATH = (
    "M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20"
    "H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z"
)
GROK_PATH = (
    "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 "
    "2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42"
    "l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292"
    "M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 "
    "7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 "
    "4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815"
)
PI_PATH = "M0 0H420V280H280V420H140V560H0ZM140 140V280H280V140ZM420 280H560V560H420Z"
OPENCODE_SHUTTER = "M180 240H60V120H180V240Z"
OPENCODE_FRAME = "M180 60H60V240H180V60ZM240 300H0V0H240V300Z"

# Optical icon sizes inside a 91x91 tile (resting / with label)
MARK_SIZE = dict(
    claude=(54, 42),
    grok=(52, 40),
    pi=(46, 36),
    opencode=(50, 38),
)


def mark_svg(who, size, rest=False, restmark="#525860"):
    if who == "claude":
        k = size / 24
        fill = restmark if rest else "#FFFFFF"
        return f'<path fill="{fill}" fill-rule="evenodd" transform="scale({k:.4f}) translate(-12 -12)" d="{CLAUDE_PATH}"/>'
    if who == "grok":
        k = size / 24
        fill = restmark if rest else "#FFFFFF"
        return f'<path fill="{fill}" transform="scale({k:.4f}) translate(-12 -12)" d="{GROK_PATH}"/>'
    if who == "pi":
        k = size / 560
        fill = restmark if rest else "#FFFFFF"
        return f'<path fill="{fill}" fill-rule="evenodd" transform="scale({k:.4f}) translate(-280 -280)" d="{PI_PATH}"/>'
    if who == "opencode":
        k = size / 300
        shutter_fill = restmark if rest else "#4B4B4B"
        shutter_op = ' opacity="0.35"' if rest else ""
        frame_fill = restmark if rest else "#EEEEEE"
        return (
            f'<g transform="scale({k:.4f}) translate(-120 -150)">'
            f'<path fill="{shutter_fill}"{shutter_op} d="{OPENCODE_SHUTTER}"/>'
            f'<path fill="{frame_fill}" d="{OPENCODE_FRAME}"/>'
            f"</g>"
        )
    raise ValueError(f"Unknown agent: {who}")


# ---- letters ----
def _find_cjk_font(candidates, target_substrings):
    for raw in candidates:
        if not raw:
            continue
        p = pathlib.Path(raw)
        if not p.exists():
            continue
        if p.suffix.lower() in (".ttc", ".otc"):
            for idx in range(12):
                try:
                    f = TTFont(p, fontNumber=idx, lazy=True)
                except Exception:
                    break
                names = " ".join(
                    filter(None, [f["name"].getDebugName(1), f["name"].getDebugName(4), f["name"].getDebugName(6)])
                )
                f.close()
                if any(sub in names for sub in target_substrings):
                    return p, idx
            return p, 0
        return p, 0
    return None, 0


class Face:
    def __init__(self, path, weight=None, font_number=0, top_ratio=0.71, precision=2):
        path = pathlib.Path(path)
        self.top_ratio = top_ratio
        self.precision = precision
        if weight is not None:
            font = instantiateVariableFont(TTFont(path), {"wght": weight})
            font.flavor = None
            data = io.BytesIO()
            font.save(data)
            hb_bytes = data.getvalue()
            self.hb = hb.Font(hb.Face(hb_bytes))
        else:
            font = TTFont(path, fontNumber=font_number)
            raw = path.read_bytes()
            self.hb = hb.Font(hb.Face(raw, font_number))
        self.glyphs = font.getGlyphSet()
        self.names = font.getGlyphOrder()
        self.upm = font["head"].unitsPerEm

    def shape(self, text, size, tight=0):
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(self.hb, buf, {"liga": False})
        k, x, run = size / self.upm, 0.0, []
        for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
            gname = self.names[info.codepoint]
            assert gname != ".notdef", f"Missing glyph in {text!r} (cp={info.codepoint})"
            run.append((gname, x + pos.x_offset * k))
            x += pos.x_advance * k + tight * size
        return run, x - (tight * size if run else 0)

    def path(self, run, size, x, y):
        fmt = f"%.{self.precision}f"
        pen = SVGPathPen(self.glyphs, lambda v: (fmt % v).rstrip("0").rstrip(".") or "0")
        k = size / self.upm
        for glyph, dx in run:
            self.glyphs[glyph].draw(TransformPen(pen, (k, 0, 0, -k, x + dx, y)))
        return pen.getCommands()


TEXT = Face(HERE / "geist.woff2", 400)
MEDIUM = Face(HERE / "geist.woff2", 500)
BOLD = Face(HERE / "geist.woff2", 600)
MONO = Face(HERE / "geist-mono.woff2", 400)

CJK_REGULAR_PATHS = [
    os.environ.get("CJK_FONT"),
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/PingFang.ttc",
]
CJK_MEDIUM_PATHS = [
    os.environ.get("CJK_MEDIUM_FONT"),
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Medium.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Medium.ttc",
    "/System/Library/Fonts/PingFang.ttc",
]

_cjk_reg_path, _cjk_reg_idx = _find_cjk_font(CJK_REGULAR_PATHS, ["Noto Sans CJK SC", "PingFang SC Regular"])
_cjk_med_path, _cjk_med_idx = _find_cjk_font(CJK_MEDIUM_PATHS, ["Noto Sans CJK SC", "PingFang SC Medium"])

ZH_TEXT = (
    Face(_cjk_reg_path, font_number=_cjk_reg_idx, top_ratio=0.84, precision=1)
    if _cjk_reg_path
    else None
)
ZH_MEDIUM = (
    Face(_cjk_med_path, font_number=_cjk_med_idx, top_ratio=0.84, precision=1)
    if _cjk_med_path
    else ZH_TEXT
)

NO_LINE_START = set("，。？！、：；”’）,.?!:;)")


def _has_cjk(text):
    return any("\u4e00" <= ch <= "\u9fff" for ch in text)


def wrap(face, text, size, width, tight):
    lines = []
    for part in text.split("\n"):
        if _has_cjk(part):
            line = ""
            for ch in part:
                longer = line + ch
                if line and ch not in NO_LINE_START and face.shape(longer, size, tight)[1] > width:
                    lines.append(line)
                    line = ch
                else:
                    line = longer
            lines.append(line)
        else:
            line = ""
            for word in part.split(" "):
                longer = (line + " " + word).strip()
                if line and face.shape(longer, size, tight)[1] > width:
                    lines.append(line)
                    line = word
                else:
                    line = longer
            lines.append(line)
    return lines


def words(text, x, y, size, width, face=TEXT, align="left", tight=-0.02, lead=1.17):
    """Path of a text whose first line has its visual top at y."""
    d = ""
    for n, line in enumerate(wrap(face, text, size, width, tight)):
        run, w = face.shape(line, size, tight)
        if align == "right":
            dx = width - w
        elif align == "center":
            dx = (width - w) / 2
        else:
            dx = 0
        d += face.path(run, size, x + dx, y + size * (face.top_ratio + n * lead))
    return d


# ---- time ----
OUT_EASE = "cubic-bezier(.2,.9,.2,1)"
IN_EASE = "cubic-bezier(.6,0,.9,.4)"
FLY = "cubic-bezier(.5,0,.3,1)"


class Picture:
    def __init__(self, theme, width, height, length, start):
        self.theme = theme
        self.c, self.w, self.h, self.T, self.start = THEMES[theme], width, height, length, start
        self.defs, self.body, self.frames = [], [], {}

    def add(self, s):
        self.body.append(s)

    def def_path(self, d):
        pid = f"p{len(self.defs)}"
        self.defs.append(f'<path id="{pid}" d="{d}"/>')
        return pid

    def story(self, first, *events):
        """first: state before the first event. events: (time, seconds, state[, easing]). Returns a class."""
        points, value, now = [], first, first
        for t, d, state, *ease in sorted(events, key=lambda e: e[0]):
            a, b = t - self.start, t + max(d, 0.001) - self.start
            assert not (a < 0 < b), ("an event crosses the first frame", t, state)
            if t < self.start:
                now = state
            a, b = a % self.T, b % self.T or self.T
            points += [(a, value, ease[0] if ease else "linear"), (b, state, "linear")]
            value = state
        assert value == first, ("the loop does not close", first, value)
        points = [(0, now, "linear")] + sorted(points, key=lambda p: p[0]) + [(self.T, now, "linear")]
        css = "".join(
            f'{100*t/self.T:.3f}%{{{v}{"" if e == "linear" else ";animation-timing-function:" + e}}}'
            for t, v, e in points
        )
        name = self.frames.setdefault((now, css), f"k{len(self.frames)}")
        return name

    def shown(self, on, off):
        return self.story("opacity:0", (on, 0.1, "opacity:1"), (off, 0.1, "opacity:0"))

    # ---- blocks ----
    def place(self, x, y):
        self.add(
            f'<rect x="{x + 4.5:g}" y="{y + 4.5:g}" width="91" height="91" rx="25.26" fill="{self.c["place"]}"/>'
        )

    def block(self, x, y, who, on=None, off=None, name=None, rest=False, beat=0, label_face=MEDIUM, label_size=11.0):
        """A block at work from on to off. Without times it is always there; rest: an agent that does not work."""
        rest_size, active_size = MARK_SIZE[who]
        self.add(f'<g transform="translate({x+50} {y+50})">')
        if rest:
            self.add(
                f'<rect x="-45.5" y="-45.5" width="91" height="91" rx="25.26" '
                f'fill="{self.c["rest"]}" stroke="{self.c["rest_stroke"]}" '
                f'stroke-opacity="{self.c["rest_stroke_op"]}" stroke-width="1"/>'
                f'{mark_svg(who, rest_size, rest=True, restmark=self.c["restmark"])}</g>'
            )
            return
        grow = shown = ""
        if on is not None:
            grow = f' class="{self.story("transform:scale(0)", (on, .4, "transform:scale(1)", OUT_EASE), (off, .28, "transform:scale(0)", IN_EASE))}"'
            shown = f' class="{self.shown(on + .08, off)}"'
        bg = TILE_BG[who]
        stroke = self.c["claude_stroke"] if who == "claude" else self.c["dark_stroke"]
        stroke_op = self.c["claude_stroke_op"] if who == "claude" else self.c["dark_stroke_op"]
        self.add(
            f'<rect{grow} x="-45.5" y="-45.5" width="91" height="91" rx="25.26" '
            f'fill="{bg}" stroke="{stroke}" stroke-opacity="{stroke_op}" stroke-width="1"/>'
        )
        mark_y = -4 if name else 0
        self.add(
            f'<g{shown}><g transform="translate(0 {mark_y})"><g class="w b{beat}">'
            f"{mark_svg(who, active_size if name else rest_size)}</g></g>"
        )
        if name:
            tight = 0.0 if _has_cjk(name) else -0.02
            ly = 23.5 if _has_cjk(name) else 25.0
            self.add(
                f'<path fill="#FFFFFF" d="{words(name, -40, ly, label_size, 80, label_face, align="center", tight=tight)}"/>'
            )
        self.add("</g></g>")

    def pips(self, x, y, count, on=None, off=None):
        kind = "" if on is None else f' class="{self.shown(on, off)}"'
        rects = "".join(
            f'<rect x="{x + 22 + n * 8.5:g}" y="{y + 11.5:g}" width="5.5" height="5.5" rx="1.4"/>'
            for n in range(count)
        )
        self.add(
            f'<g{kind} fill="#FFFFFF" stroke="{self.c["pip_stroke"]}" '
            f'stroke-opacity="{self.c["pip_stroke_op"]}" stroke-width="0.6">{rects}</g>'
        )

    def mail(self, t, a, b, d=0.5):
        at = lambda p: f"transform:translate({p[0]:g}px,{p[1]:g}px)"
        k = self.story(
            "opacity:0;" + at(a),
            (t, 0, "opacity:1;" + at(a), FLY),
            (t + 0.002, d, "opacity:1;" + at(b), FLY),
            (t + d + 0.01, 0, "opacity:0;" + at(b)),
            (t + d + 0.1, 0, "opacity:0;" + at(a)),
        )
        self.add(
            f'<rect class="{k}" x="-6.5" y="-6.5" width="13" height="13" rx="3.5" '
            f'fill="#FFFFFF" stroke="#000000" stroke-opacity="0.24" stroke-width="1"/>'
        )

    # ---- words ----
    def sheet(self, w, h, *moves):
        """White paper. moves: (time, seconds, x, y, scale x, scale y); scale 0 hides it."""

        def state(x, y, sx, sy):
            return f"opacity:{1 if sx else 0};transform:translate({x:g}px,{y:g}px) scale({sx or .08:g},{sy or .08:g})"

        k = self.story(state(*moves[-1][2:]), *[(m[0], m[1], state(*m[2:]), FLY) for m in moves])
        self.add(f'<rect class="{k}" x="{-w/2:g}" y="{-h/2:g}" width="{w:g}" height="{h:g}" rx="14" fill="{self.c["paper"]}"/>')

    def text(self, d, on=None, off=None, fill="#0a0a0a"):
        kind = "" if on is None else f' class="{self.shown(on, off)}"'
        self.add(f'<path{kind} fill="{fill}" d="{d}"/>')

    def use_text(self, pid, on=None, off=None, fill="#0a0a0a", dy=0):
        kind = "" if on is None else f' class="{self.shown(on, off)}"'
        y_attr = f' y="{dy:g}"' if dy else ""
        self.add(f'<use{kind}{y_attr} href="#{pid}" fill="{fill}"/>')

    def save(self, file, title):
        rules = "".join(f".{n}{{{now};animation:{n} {self.T:g}s infinite}}" for (now, _), n in self.frames.items())
        keys = "".join(f"@keyframes {n}{{{css}}}" for (_, css), n in self.frames.items())
        beat = "@keyframes w{0%,49%{transform:none}50%,100%{transform:translateY(-4px)}}.w{animation:w 1.2s infinite}" + "".join(
            f".b{n}{{animation-delay:-{n*.25:g}s}}" for n in range(5)
        )
        defs_xml = f"<defs>{''.join(self.defs)}</defs>" if self.defs else ""
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w*2}" height="{self.h*2}" '
            f'viewBox="0 0 {self.w} {self.h}" role="img"><title>{title}</title>'
            f"<style>{beat}{rules}{keys}@media(prefers-reduced-motion:reduce){{*{{animation:none!important}}}}</style>"
            f"{defs_xml}{''.join(self.body)}</svg>"
        )
        out_path = OUT / file
        out_path.write_text(svg)
        size_kb = len(svg.encode("utf-8")) / 1024
        print(f"{file}: {size_kb:.1f} kB")
        assert len(svg.encode("utf-8")) < 500 * 1024, f"{file} exceeds 500 kB ({size_kb:.1f} kB)"


# ---- the three small ones: the upper middle of the V, with 16 units of air below ----
SPOT = {1: (0, 0), 5: (0, 100), 2: (300, 0), 6: (300, 100)}
SLOT = {"a": (200, 50), "b": (200, 150)}


def slot(p, which, side, on, off):
    x, y = SLOT[which]
    edge = (112, y) if side == "left" else (288, y)
    p.sheet(192, 91, (on - 0.37, 0, *edge, 0.08, 0.16), (on - 0.36, 0.36, x, y, 1, 1), (off, 0, x, y, 0, 0))


def line(text, which, align="left", face=TEXT, size=19.0, tight=-0.02, lead=1.2, y_offset=-36):
    return words(text, 113, SLOT[which][1] + y_offset, size, 174, face, align, tight=tight, lead=lead)


COPY = {
    "en": dict(
        suffix="",
        face=TEXT,
        label_face=MEDIUM,
        label_size=10.8,
        body_size=18.8,
        body_tight=-0.02,
        body_lead=1.2,
        body_y=-35,
        names=dict(cart="Cart", catalog="Catalog", checkout="Checkout page", payment="Payment", slow="Slow phone"),
        talk_title="Two agents write to each other",
        talk_a="The cart sends the\nstock now.\nDon’t ask again.",
        talk_b="Taken out.\nOne request less.",
        handoff_title="One agent hits its limit and another program takes over its block",
        handoff_1="Payment works.\nTwo tests are left.",
        handoff_2="Usage limit reached.",
        handoff_3="I have the messages\nand the changes.\nI’ll write the tests.",
        notes_title="All agents have gone, the rule stays, and the next agent follows it",
        notes_rule="Ask me before you\nadd a package.",
        notes_reply="I’ll ask you before\nI add a package.",
        hl_pad_top=2.5,
        hl_height=22.0,
    ),
    "zh": dict(
        suffix="-zh",
        face=ZH_TEXT,
        label_face=ZH_MEDIUM,
        label_size=11.8,
        body_size=17.5,
        body_tight=0.0,
        body_lead=1.32,
        body_y=-34,
        names=dict(cart="购物车", catalog="商品目录", checkout="结账页", payment="支付", slow="手机端慢"),
        talk_title="两个 Agent 互相发消息",
        talk_a="购物车现在会\n带上库存，\n不用再查。",
        talk_b="已去掉，\n少一次请求。",
        handoff_title="一个 Agent 用完额度，另一个接替它的方块继续做",
        handoff_1="支付改好了，\n还剩两个测试。",
        handoff_2="额度已用完。",
        handoff_3="消息和改动\n都在我这里，\n我来写测试。",
        notes_title="所有 Agent 都已离开，规则还在，下一个 Agent 照样遵守",
        notes_rule="加依赖包之前\n先问我。",
        notes_reply="加依赖包之前\n我会先问你。",
        hl_pad_top=2.0,
        hl_height=21.5,
    ),
}


def talk(theme, lang):
    cfg = COPY[lang]
    face, lf, ls = cfg["face"], cfg["label_face"], cfg["label_size"]
    n = cfg["names"]
    p = Picture(theme, 400, 216, 9, 5.6)
    p.block(*SPOT[1], "claude", name=n["cart"], label_face=lf, label_size=ls)
    p.block(*SPOT[6], "opencode", name=n["checkout"], beat=2, label_face=lf, label_size=ls)
    p.block(*SPOT[5], "grok", rest=True)
    p.block(*SPOT[2], "claude", rest=True)
    p.pips(*SPOT[6], 1, 3.1, 8.5)
    p.pips(*SPOT[1], 1, 5.3, 8.5)
    slot(p, "a", "left", 0.8, 8.6)
    slot(p, "b", "right", 3.8, 8.6)
    p.text(line(cfg["talk_a"], "a", "left", face, cfg["body_size"], cfg["body_tight"], cfg["body_lead"], cfg["body_y"]), 0.8, 8.5)
    p.text(line(cfg["talk_b"], "b", "right", face, cfg["body_size"], cfg["body_tight"], cfg["body_lead"], cfg["body_y"]), 3.8, 8.5)
    p.mail(2.6, (285, 85), (350, 150))
    p.mail(4.8, (115, 110), (50, 50))
    p.save(f"talk{cfg['suffix']}-{theme}.svg", cfg["talk_title"])


def handoff(theme, lang):
    cfg = COPY[lang]
    face, lf, ls = cfg["face"], cfg["label_face"], cfg["label_size"]
    n = cfg["names"]
    p = Picture(theme, 400, 216, 12, 8.6)
    p.place(*SPOT[6])
    p.block(*SPOT[1], "claude", name=n["cart"], beat=1, label_face=lf, label_size=ls)
    p.block(*SPOT[5], "grok", name=n["catalog"], beat=3, label_face=lf, label_size=ls)
    p.block(*SPOT[2], "opencode", name=n["checkout"], beat=2, label_face=lf, label_size=ls)
    p.add(f'<g class="{p.shown(3.0, 6.6)}">')
    p.block(*SPOT[6], "claude", rest=True)
    p.add("</g>")
    p.block(*SPOT[6], "claude", 0.2, 3.1, n["payment"], label_face=lf, label_size=ls)
    p.block(*SPOT[6], "pi", 6.1, 11.6, n["payment"], beat=4, label_face=lf, label_size=ls)
    p.pips(*SPOT[6], 3)
    slot(p, "b", "right", 0.8, 11.6)
    command = "vibest handoff\nses_7f3a\n--harness pi"
    w = max(MONO.shape(l, 16.5, -0.03)[1] for l in command.split("\n"))
    cmd_b = words(command, 287 - w, SLOT["b"][1] - 35, 16.5, 174, MONO, tight=-0.03, lead=1.34)
    p1 = p.def_path(line(cfg["handoff_1"], "b", "right", face, cfg["body_size"], cfg["body_tight"], cfg["body_lead"], cfg["body_y"]))
    p2 = p.def_path(line(cfg["handoff_2"], "b", "right", face, cfg["body_size"], cfg["body_tight"], cfg["body_lead"], cfg["body_y"]))
    p3 = p.def_path(cmd_b)
    p4 = p.def_path(line(cfg["handoff_3"], "b", "right", face, cfg["body_size"], cfg["body_tight"], cfg["body_lead"], cfg["body_y"]))
    said = [(0.8, p1, True), (2.9, p2, True), (4.7, p3, True), (6.9, p4, False)]
    p.sheet(192, 91, (2.9, 0, *SLOT["a"], 1, 1), (11.6, 0, *SLOT["a"], 0, 0))
    ends = [t for t, _, _ in said[1:]] + [11.5]
    for i, (t, pid, moves_up) in enumerate(said):
        p.use_text(pid, t, ends[i])
        if moves_up:
            p.use_text(pid, ends[i], ends[i + 1], dy=-100)
    p.mail(5.7, (297, 150), (350, 150), 0.4)
    p.save(f"handoff{cfg['suffix']}-{theme}.svg", cfg["handoff_title"])


def notes(theme, lang):
    cfg = COPY[lang]
    face, lf, ls = cfg["face"], cfg["label_face"], cfg["label_size"]
    n = cfg["names"]
    p = Picture(theme, 400, 216, 10, 6)
    for spot_id in (1, 5, 2, 6):
        p.place(*SPOT[spot_id])
    initial = [(1, "claude", n["cart"]), (5, "grok", n["catalog"]), (2, "pi", n["payment"]), (6, "opencode", n["checkout"])]
    for idx, (i, who, label) in enumerate(initial):
        p.block(*SPOT[i], who, 0.2 + idx * 0.1, 1.6 + idx * 0.15, label, beat=idx, label_face=lf, label_size=ls)
    p.block(*SPOT[6], "grok", 3.2, 9.4, n["slow"], beat=2, label_face=lf, label_size=ls)
    p.add(f'<rect x="104" y="4.5" width="192" height="91" rx="14" fill="{p.c["paper"]}"/>')
    rows = wrap(face, cfg["notes_rule"], cfg["body_size"], 174, cfg["body_tight"])
    top_y = SLOT["a"][1] + cfg["body_y"]
    step = cfg["body_size"] * cfg["body_lead"]
    for idx, row in enumerate(rows):
        w = face.shape(row, cfg["body_size"], cfg["body_tight"])[1]
        k = p.story("transform:scale(0,1)", (4.0 + idx * 0.22, 0.3, "transform:scale(1,1)"), (9.4, 0.001, "transform:scale(0,1)"))
        hl_y = top_y + idx * step - cfg["hl_pad_top"]
        p.add(
            f'<g transform="translate(110 {hl_y:.2f})">'
            f'<rect class="{k}" x="0" y="0" width="{w + 6:.1f}" height="{cfg["hl_height"]:.1f}" rx="4" fill="{p.c["highlight"]}"/>'
            f"</g>"
        )
    p.text(line(cfg["notes_rule"], "a", "left", face, cfg["body_size"], cfg["body_tight"], cfg["body_lead"], cfg["body_y"]))
    slot(p, "b", "right", 4.9, 9.5)
    p.text(line(cfg["notes_reply"], "b", "right", face, cfg["body_size"], cfg["body_tight"], cfg["body_lead"], cfg["body_y"]), 4.9, 9.4)
    p.mail(3.4, (285, 85), (350, 150))
    p.save(f"notes{cfg['suffix']}-{theme}.svg", cfg["notes_title"])


OUT.mkdir(parents=True, exist_ok=True)
langs = ["en"] + (["zh"] if ZH_TEXT is not None else [])
if ZH_TEXT is None:
    print("WARNING: No CJK font found; skipped Chinese SVGs")
for lang in langs:
    for theme in THEMES:
        talk(theme, lang)
        handoff(theme, lang)
        notes(theme, lang)
