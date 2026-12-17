#!/usr/bin/env python3
"""Generate SVG mockups of the opencode-usage-panel UI (hero, sidebar, /ctx panel)."""
from __future__ import annotations

import os
import sys
import unicodedata

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))

FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", monospace'

LIGHT = dict(
    bg="#F1F2F4", panel="#FAFAFB", ink="#26262B", muted="#54545C", faint="#85858C",
    border="#D9DAE0", ramp=["#3674A5", "#4C86B5", "#6498C3", "#7EAACF"],
    empty="#E3E5EA", dot="#B6BAC2", green="#2E7D4F", yellow="#8A6A12", shell="#E8EAEE",
)
DARK = dict(
    bg="#16181F", panel="#1D2029", ink="#E4E6EE", muted="#A7AEC0", faint="#767D90",
    border="#323645", ramp=["#C9E2F7", "#ADCFED", "#92BDE2", "#77ABD7"],
    empty="#242733", dot="#4C5162", green="#7FD6A0", yellow="#E0C070", shell="#232733",
)

SPARK = [254.7, 257.0, 261.9, 259.3, 266.2, 275.9, 283.9, 279.9, 284.5, 289.1,
         293.7, 291.4, 296.0, 297.7, 299.1]

# Snapshot used by every mockup: an OpenCode Go session (deepseek-v4.1-flash).
ITEMS = [("Shell 输出", "177.1k", "59%", 177.1), ("模型推理", "38.8k", "13%", 38.8),
         ("压缩摘要", "21.2k", "7%", 21.2), ("其他", "62.3k", "21%", 62.3)]
USED = "299.4k"
REMAIN = "700.6k"
REMAIN_PCT = "70.1%"
FOOTER_STATUS = "20轮/200步 · 162t/s · 输出185.9k · 缓存96.5% · $0.178 · 上下文 29.9%"


def esc(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def char_w(ch: str, size: float) -> float:
    if unicodedata.east_asian_width(ch) in ("W", "F"):
        return size
    return size * 0.6


def text_w(text: str, size: float) -> float:
    return sum(char_w(c, size) for c in text)


def tint(c1, c2, t):
    a = [int(c1[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(c2[i:i + 2], 16) for i in (1, 3, 5)]
    return "#%02x%02x%02x" % tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


class SVG:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.parts = [
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="100%" '
            f'font-family=\'{FONT}\'>'
        ]

    def rect(self, x, y, w, h, fill, rx=0, stroke=None, sw=1, opacity=None):
        extra = f' stroke="{stroke}" stroke-width="{sw}"' if stroke else ""
        if opacity is not None:
            extra += f' opacity="{opacity}"'
        self.parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}"{extra}/>')

    def text(self, x, y, s, fill, size=13, weight=400, anchor="start"):
        if not s:
            return
        self.parts.append(
            f'<text x="{x:.1f}" y="{y:.1f}" fill="{fill}" font-size="{size}" font-weight="{weight}" '
            f'text-anchor="{anchor}">{esc(s)}</text>'
        )

    def runs(self, x, y, parts, size=13):
        """Lay out coloured runs left to right; leading spaces become real offsets."""
        cursor = x
        for s, fill, weight in parts:
            lead = len(s) - len(s.lstrip(" "))
            if lead:
                cursor += text_w(" " * lead, size)
            body = s[lead:]
            self.text(cursor, y, body, fill, size, weight)
            cursor += text_w(body, size)
        return cursor

    def line(self, x1, y1, x2, y2, stroke, sw=1, dash=None, opacity=None):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        o = f' opacity="{opacity}"' if opacity is not None else ""
        self.parts.append(
            f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{stroke}" '
            f'stroke-width="{sw}"{d}{o}/>'
        )

    def polyline(self, pts, stroke, sw=2):
        p = " ".join(f"{x:.1f},{y:.1f}" for x, y in pts)
        self.parts.append(
            f'<polyline points="{p}" fill="none" stroke="{stroke}" stroke-width="{sw}" '
            f'stroke-linecap="round" stroke-linejoin="round"/>'
        )

    def circle(self, cx, cy, r, fill):
        self.parts.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r}" fill="{fill}"/>')

    def raw(self, markup):
        self.parts.append(markup)

    def save(self, path):
        self.parts.append("</svg>")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("\n".join(self.parts) + "\n")


def spark_points(x, y, w, h, values, pad=3):
    lo, hi = min(values), max(values)
    span = hi - lo or 1
    n = len(values)
    return [
        (x + pad + i * (w - 2 * pad) / (n - 1),
         y + pad + (1 - (v - lo) / span) * (h - 2 * pad))
        for i, v in enumerate(values)
    ]


def frame(s, x, y, w, h, theme):
    s.rect(x, y, w, h, theme["panel"], 12, theme["border"])


def sidebar(theme, path):
    size = 13.2
    cw = size * 0.6
    pad = 16
    colw = 34 * cw
    lh = size * 1.62
    inner_w = colw + pad * 2
    canvas_w = 660

    def body(s, x0, y0):
        x = x0 + pad
        right = x + colw
        y = y0 + pad + size

        s.runs(x, y, [("上下文 ", theme["ink"], 600), ("29.9%", theme["green"], 600),
                      (" · ", theme["faint"], 400), ("健康", theme["green"], 600)], size)
        y += lh
        s.text(x, y, f"{USED} / 1m tokens", theme["muted"], size)
        y += lh * 1.15

        chart_h = lh * 3.9
        axis = 52
        s.text(x, y + lh * 0.15, "299.1k", theme["muted"], size * 0.88)
        s.text(x, y + chart_h + lh * 0.15, "254.7k", theme["muted"], size * 0.88)
        s.line(x + axis - 8, y - lh * 0.5, x + axis - 8, y + chart_h + lh * 0.35, theme["border"])
        s.polyline(spark_points(x + axis, y - lh * 0.3, colw - axis - 2, chart_h + lh * 0.3, SPARK),
                   theme["ramp"][0], 2)
        y += chart_h + lh * 1.25
        s.text(x, y, "近16步 · 高 299.1k 低 254.7k", theme["muted"], size)
        y += lh * 1.2

        s.text(x, y, f"构成 · 已用 {USED}", theme["ink"], size, 600)
        y += lh * 0.95
        bar_h = 15
        total = sum(item[3] for item in ITEMS)
        bx = x
        for i, item in enumerate(ITEMS):
            seg = colw * item[3] / total
            s.rect(bx, y, seg, bar_h, theme["ramp"][i])
            bx += seg
        y += bar_h + lh * 1.15

        for i, (name, val, pct, _) in enumerate(ITEMS):
            s.circle(x + 4.5, y - size * 0.32, 4, theme["ramp"][i])
            s.text(x + 15, y, name, theme["ink"], size)
            s.text(right - 48, y, val, theme["muted"], size, 400, "end")
            s.text(right, y, pct, theme["faint"], size, 400, "end")
            y += lh * 0.98
        s.text(x, y, f"剩余 {REMAIN} · {REMAIN_PCT} 可用", theme["muted"], size)
        y += lh * 1.35
        s.text(x, y, "缓存命中 96.5% · 读 68.2m", theme["muted"], size)
        y += lh
        s.text(x, y, "费用 $0.178 · Go 计价", theme["muted"], size)
        y += lh
        s.text(x, y, "Go 额度 5h 剩 97%", theme["muted"], size)
        y += lh
        s.text(x, y, "周 剩 99% · 月 剩 100%", theme["muted"], size)
        y += lh
        s.text(x, y, "20 轮 · 200 步 · 162 tok/s", theme["muted"], size)
        return y

    probe = SVG(canvas_w, 10)
    end_y = body(probe, 0, 0)
    inner_h = end_y + pad
    canvas_h = round(inner_h) + 56
    s = SVG(canvas_w, round(canvas_h))
    s.rect(0, 0, canvas_w, round(canvas_h), theme["bg"])
    x0 = (canvas_w - inner_w) / 2
    y0 = 28
    s.rect(x0, y0, inner_w, inner_h, theme["panel"], 12, theme["border"])
    body(s, x0, y0)
    s.save(path)


def panel(theme, path):
    size = 13.2
    pad = 18
    inner_w = 520
    canvas_w = 700
    lh = size * 1.58

    def body(s, x0, y0):
        x = x0 + pad
        w = inner_w - pad * 2
        right = x + w
        y = y0 + pad + size

        s.runs(x, y, [("用量详情", theme["ink"], 600), ("   esc 关闭", theme["faint"], 400)], size)
        y += lh
        s.text(x, y, "opencode-go/deepseek-v4.1-flash#high", theme["faint"], size * 0.92)
        y += lh * 0.72
        s.line(x, y, right, y, theme["border"])
        y += lh * 0.95

        s.text(x, y, "上下文窗口", theme["ink"], size, 600)
        y += lh * 1.05
        s.runs(x, y, [("已用 ", theme["muted"], 400), ("299,374", theme["ink"], 400),
                      (" / 1,000,000", theme["muted"], 400),
                      ("  29.9%", theme["green"], 600),
                      (" · ", theme["faint"], 400), ("健康", theme["green"], 600)], size)
        y += lh * 1.1
        bar_h = 14
        used = 0.299
        trigger = 0.85
        s.rect(x, y, w * used, bar_h, theme["ramp"][1])
        s.rect(x + w * used, y, w * (trigger - used), bar_h, theme["empty"])
        s.rect(x + w * trigger, y, w * (1 - trigger), bar_h, tint(theme["empty"], theme["bg"], 0.5))
        s.line(x + w * used, y - 3, x + w * used, y + bar_h + 3, theme["ink"], 1.8)
        y += bar_h + lh * 1.05
        s.text(x, y, f"自动压缩线 850k · 剩余 {REMAIN}（{REMAIN_PCT}）", theme["muted"], size)
        y += lh * 1.45

        s.text(x, y, "上下文增长 · 近 16 步", theme["ink"], size, 600)
        y += lh
        s.text(x, y, "每步 = 该步实际发出的提示词 token", theme["faint"], size * 0.92)
        y += lh * 1.15
        chart_h = lh * 3.3
        axis = 52
        s.text(x, y + lh * 0.15, "299.1k", theme["muted"], size * 0.88)
        s.text(x, y + chart_h + lh * 0.15, "254.7k", theme["muted"], size * 0.88)
        s.line(x + axis - 8, y - lh * 0.45, x + axis - 8, y + chart_h + lh * 0.3, theme["border"])
        s.polyline(spark_points(x + axis, y - lh * 0.25, w - axis, chart_h + lh * 0.25, SPARK),
                   theme["ramp"][0], 2)
        y += chart_h + lh * 1.05
        s.text(x, y, "高 299.1k · 低 254.7k", theme["muted"], size)
        y += lh * 1.1
        s.line(x, y, right, y, theme["border"])
        y += lh * 0.95

        s.text(x, y, "窗口构成 · 1m tokens", theme["ink"], size, 600)
        y += lh
        s.text(x, y, "面积 = token 数，灰色为未使用空间", theme["faint"], size * 0.92)
        y += lh * 1.15

        map_h = lh * 6.2
        used_w = max(28, w * 0.299)
        aside_w = w - used_w
        gap = 3
        s.rect(x + used_w, y, aside_w, map_h, theme["empty"], 4)
        s.raw(
            f'<pattern id="dots{id(theme)}" width="15" height="15" patternUnits="userSpaceOnUse">'
            f'<circle cx="4" cy="4" r="1.15" fill="{theme["dot"]}"/>'
            f'<circle cx="11" cy="11" r="1.15" fill="{theme["dot"]}"/></pattern>'
        )
        s.rect(x + used_w + 7, y + 7, aside_w - 14, map_h - 14, f'url(#dots{id(theme)})')
        s.text(x + used_w + 10, y + lh * 0.95, "剩余空间", theme["muted"], size)
        s.text(x + used_w + 10, y + lh * 1.8, f"{REMAIN} · {REMAIN_PCT}", theme["faint"], size * 0.9)

        shell_w = used_w * 0.592
        s.rect(x, y, shell_w - gap, map_h - gap, tint(theme["bg"], theme["ramp"][0], 0.22), 4)
        s.text(x + 7, y + lh * 0.92, "Shell", tint(theme["ramp"][0], theme["ink"], 0.75), size * 0.86)
        s.text(x + 7, y + lh * 1.75, "输出", tint(theme["ramp"][0], theme["ink"], 0.75), size * 0.86)

        rx = x + shell_w
        rw = used_w - shell_w
        h1 = map_h * 0.46
        s.rect(rx, y, rw, h1 - gap, tint(theme["bg"], theme["ramp"][1], 0.22), 4)
        s.text(rx + 4, y + lh * 0.85, "推理", tint(theme["ramp"][1], theme["ink"], 0.75), size * 0.8)
        h2 = map_h * 0.28
        s.rect(rx, y + h1, rw, h2 - gap, tint(theme["bg"], theme["ramp"][2], 0.22), 4)
        s.text(rx + 4, y + h1 + lh * 0.82, "摘要", tint(theme["ramp"][2], theme["ink"], 0.75), size * 0.78)
        s.rect(rx, y + h1 + h2, rw, map_h - h1 - h2 - gap, tint(theme["bg"], theme["ramp"][3], 0.22), 4)
        s.text(rx + 4, y + h1 + h2 + lh * 0.8, "其他", tint(theme["ramp"][3], theme["ink"], 0.75), size * 0.78)
        y += map_h + lh * 1.15

        items = [("Shell 输出", "177.1k", 0), ("其他", "62.3k", 3),
                 ("模型推理", "38.8k", 1), ("压缩摘要", "21.2k", 2), ("剩余", "700.6k", None)]
        col = w / 2
        for idx, (name, val, ci) in enumerate(items):
            cx = x + (idx % 2) * col
            cy = y + (idx // 2) * lh * 0.95
            fill = theme["dot"] if ci is None else theme["ramp"][ci]
            s.circle(cx + 4, cy - size * 0.32, 3.8, fill)
            s.text(cx + 13, cy, name, theme["ink"], size * 0.9)
            s.text(cx + col - 12, cy, val, theme["muted"], size * 0.9, 400, "end")
        y += lh * 2.9
        s.line(x, y, right, y, theme["border"])
        y += lh * 0.95

        s.text(x, y, "本次会话累计", theme["ink"], size, 600)
        y += lh
        for line in ("新增输入 2.5m · 输出 185.9k · 推理 249.5k",
                     "缓存读 68.2m · 缓存写 0 · 未命中 10 次",
                     "缓存命中 96.5%（最近一次 99.8%）",
                     "20 轮 · 200 步 · 161.6 tok/s",
                     "费用 $0.178（Go 计价） · 压缩 2 次 · 当前已压缩"):
            s.text(x, y, line, theme["muted"], size * 0.95)
            y += lh * 0.95
        y += lh * 0.12
        for line in ("OpenCode Go · Personal · 5 小时 已用 3% · 剩 97% · 今天 21:02 重置",
                     "本周 已用 1% · 剩 99% · 12月21日 08:00 重置",
                     "本月 已用 0% · 剩 100% · 2027年1月16日 15:35 重置"):
            s.text(x, y, line, theme["muted"], size * 0.95)
            y += lh * 0.95
        y += lh * 0.25
        s.text(x, y, "说明 · 缓存命中 = 缓存读 / 全部输入", theme["faint"], size * 0.9)
        y += lh * 0.92
        s.text(x, y, "说明 · 速率 = 输出 token / 生成耗时", theme["faint"], size * 0.9)
        return y

    probe = SVG(canvas_w, 10)
    end_y = body(probe, 0, 0)
    inner_h = end_y + pad
    canvas_h = round(inner_h) + 56
    s = SVG(canvas_w, canvas_h)
    s.rect(0, 0, canvas_w, canvas_h, theme["bg"])
    x0 = (canvas_w - inner_w) / 2
    y0 = 28
    s.rect(x0, y0, inner_w, inner_h, theme["panel"], 12, theme["border"])
    body(s, x0, y0)
    s.save(path)


def hero(theme, path):
    w, h = 1120, 600
    s = SVG(w, h)
    s.rect(0, 0, w, h, theme["bg"])
    pad = 24
    s.rect(pad, pad, w - pad * 2, h - pad * 2, theme["panel"], 14, theme["border"])
    for i in range(3):
        s.circle(pad + 22 + i * 18, pad + 22, 5, tint(theme["bg"], theme["faint"], 0.5 - i * 0.15))
    s.line(pad, pad + 44, w - pad, pad + 44, theme["border"])

    cx = pad + 40
    cy = pad + 88
    for bw in (300, 420, 250, 360, 300):
        s.rect(cx, cy, bw, 11, tint(theme["panel"], theme["muted"], 0.28), 5)
        cy += 25
    cy += 6
    s.rect(cx, cy, 470, 78, tint(theme["panel"], theme["muted"], 0.2), 10)
    s.runs(cx + 16, cy + 30, [("/ctx", theme["ink"], 600), ("  展开完整的窗口构成", theme["muted"], 400)], 15)
    s.text(cx + 16, cy + 56, "Esc 关闭", theme["faint"], 13)

    sx = w - pad - 380
    sy = pad + 64
    s.line(sx - 22, pad + 44, sx - 22, h - pad - 46, theme["border"])
    s.runs(sx, sy, [("上下文 ", theme["ink"], 600), ("29.9%", theme["green"], 600),
                    (" · ", theme["faint"], 400), ("健康", theme["green"], 600)], 15)
    s.text(sx, sy + 24, "299.4k / 1m tokens", theme["muted"], 13.5)

    ch = 84
    ctop = sy + 44
    s.text(sx, ctop + 12, "299.1k", theme["muted"], 12.5)
    s.text(sx, ctop + ch, "254.7k", theme["muted"], 12.5)
    s.line(sx + 54, ctop - 4, sx + 54, ctop + ch + 6, theme["border"])
    s.polyline(spark_points(sx + 62, ctop, 286, ch, SPARK), theme["ramp"][0], 2.4)
    s.text(sx, ctop + ch + 28, "近16步 · 高 299.1k 低 254.7k", theme["muted"], 12.5)

    by = ctop + ch + 60
    s.text(sx, by - 14, f"构成 · 已用 {USED}", theme["ink"], 14, 600)
    bx = sx
    total = sum(item[3] for item in ITEMS)
    for i, item in enumerate(ITEMS):
        seg = 320 * item[3] / total
        s.rect(bx, by, seg, 15, theme["ramp"][i])
        bx += seg
    ly = by + 38
    for i, (name, val, pct, _) in enumerate(ITEMS):
        s.circle(sx + 5, ly - 5, 3.8, theme["ramp"][i])
        s.text(sx + 15, ly, name, theme["ink"], 13)
        s.text(sx + 196, ly, val, theme["muted"], 13, 400, "end")
        s.text(sx + 264, ly, pct, theme["faint"], 13, 400, "end")
        ly += 19
    for line in ("剩余 700.6k · 70.1% 可用", "缓存命中 96.5% · 读 68.2m", "费用 $0.178 · Go 计价",
                 "Go 额度 5h 剩 97%", "周 剩 99% · 月 剩 100%", "20 轮 · 200 步 · 162 tok/s"):
        s.text(sx, ly + 4, line, theme["muted"], 13)
        ly += 20

    fy = h - pad - 30
    s.line(pad, fy - 20, w - pad, fy - 20, theme["border"])
    s.text(pad + 40, fy + 8, "esc interrupt", theme["faint"], 13)
    s.text(w - pad - 40, fy + 8, FOOTER_STATUS, theme["muted"], 13.5, 400, "end")
    s.save(path)


def footer(theme, path):
    size = 15
    status = FOOTER_STATUS
    left = "esc interrupt"
    w = round(40 + text_w(left, size) + 44 + text_w(status, size) + 40)
    h = 86
    s = SVG(w, h)
    s.rect(0, 0, w, h, theme["bg"])
    s.rect(16, 14, w - 32, h - 28, theme["panel"], 12, theme["border"])
    mid = 14 + (h - 28) / 2 + 5
    s.text(40, mid, left, theme["faint"], size)
    s.text(w - 40, mid, status, theme["muted"], size, 400, "end")
    s.save(path)


if __name__ == "__main__":
    sidebar(LIGHT, os.path.join(OUT, "sidebar-light.svg"))
    sidebar(DARK, os.path.join(OUT, "sidebar-dark.svg"))
    panel(LIGHT, os.path.join(OUT, "panel-light.svg"))
    panel(DARK, os.path.join(OUT, "panel-dark.svg"))
    hero(LIGHT, os.path.join(OUT, "hero-light.svg"))
    hero(DARK, os.path.join(OUT, "hero-dark.svg"))
    footer(LIGHT, os.path.join(OUT, "footer-light.svg"))
    footer(DARK, os.path.join(OUT, "footer-dark.svg"))
    print("written to", OUT)
