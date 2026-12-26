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
    border="#D9DAE0", ramp=["#7D3C5A", "#B65B3B", "#C9872A", "#D9B36C"],
    empty="#E3E5EA", dot="#B6BAC2", green="#2E7D4F", yellow="#8A6A12", shell="#E8EAEE",
)
DARK = dict(
    bg="#16181F", panel="#1D2029", ink="#E4E6EE", muted="#A7AEC0", faint="#767D90",
    border="#323645", ramp=["#F1C97A", "#E3A458", "#D5856A", "#B2657C"],
    empty="#242733", dot="#4C5162", green="#7FD6A0", yellow="#E0C070", shell="#232733",
)

SPARK = [543.7, 544.7, 546.9, 545.7, 548.8, 553.1, 556.7, 554.9, 556.9, 558.9,
         560.9, 559.9, 562.0, 562.8, 563.4]

# Snapshot used by every mockup: an OpenCode Go session (deepseek-v4.1-flash).
ITEMS = [("Shell 输出", "250.8k", "44%", 250.8), ("模型推理", "171k", "30%", 171.0),
         ("其他", "82.6k", "15%", 82.6), ("Code Mode", "59.2k", "11%", 59.2)]
USED = "563.6k"
REMAIN = "436.4k"
REMAIN_PCT = "43.6%"
USED_PCT = "56.4%"
HIGH = "563.4k"
LOW = "543.7k"
FOOTER_STATUS = "23轮/606步 · 194t/s · 输出237.3k · 缓存96.9% · 上下文56.4%"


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


def quota_rows(s, x, y, rows, theme, size, lh, label_cells=6, bar_cells=10):
    """Draw quota progress bars: rows = (label, percent, filled cells, suffix)."""
    cw = size * 0.6
    label_w = label_cells * cw
    bar_w = bar_cells * (cw + 0.5)
    for label, pct, cells, suffix in rows:
        s.text(x, y, label, theme["muted"], size)
        for cell in range(bar_cells):
            active = cell < cells
            s.rect(x + label_w + cell * (cw + 0.5), y - size * 0.8, cw - 0.8, size * 0.86,
                   theme["ramp"][0] if active else theme["border"], 1.5)
        text = suffix if suffix else f"{pct}%"
        s.text(x + label_w + bar_w + 4, y, text, theme["muted"], size)
        y += lh
    return y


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

        s.runs(x, y, [("上下文 ", theme["ink"], 600), ("56.4%", theme["green"], 600),
                      (" · ", theme["faint"], 400), ("健康", theme["green"], 600)], size)
        y += lh
        s.text(x, y, f"{USED} / 1m tokens", theme["muted"], size)
        y += lh * 1.15

        chart_h = lh * 3.9
        axis = 52
        s.text(x, y + lh * 0.15, HIGH, theme["muted"], size * 0.88)
        s.text(x, y + chart_h + lh * 0.15, LOW, theme["muted"], size * 0.88)
        s.line(x + axis - 8, y - lh * 0.5, x + axis - 8, y + chart_h + lh * 0.35, theme["border"])
        s.polyline(spark_points(x + axis, y - lh * 0.3, colw - axis - 2, chart_h + lh * 0.3, SPARK),
                   theme["ramp"][0], 2)
        y += chart_h + lh * 1.25
        s.text(x, y, f"近16步 · 高 {HIGH} 低 {LOW}", theme["muted"], size)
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
        s.text(x, y, "缓存命中 96.9% · 读 132.9m", theme["muted"], size)
        y += lh
        y = quota_rows(s, x, y, [("Go 5h", 9, 1, ""), ("Go 周", 43, 4, ""), ("Go 月", 44, 4, "")],
                       theme, size, lh)
        s.text(x, y, "23 轮 · 606 步 · 194 tok/s", theme["muted"], size)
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
        s.text(x, y, "opencode-go/deepseek-v4.1-flash#max", theme["muted"], size * 0.92)
        y += lh * 0.72
        s.line(x, y, right, y, theme["border"])
        y += lh * 0.95

        s.text(x, y, "上下文窗口", theme["ink"], size, 600)
        y += lh * 1.05
        s.runs(x, y, [("已用 ", theme["muted"], 400), ("563,615", theme["ink"], 400),
                      (" / 1,000,000", theme["muted"], 400),
                      ("  56.4%", theme["green"], 600),
                      (" · ", theme["faint"], 400), ("健康", theme["green"], 600)], size)
        y += lh * 1.1
        bar_h = 14
        used = 0.564
        trigger = 0.85
        s.rect(x, y, w * used, bar_h, theme["ramp"][0])
        s.rect(x + w * used, y, w * (trigger - used), bar_h, theme["empty"])
        s.rect(x + w * trigger, y, w * (1 - trigger), bar_h, tint(theme["empty"], theme["bg"], 0.5))
        s.line(x + w * used, y - 3, x + w * used, y + bar_h + 3, theme["ink"], 1.8)
        y += bar_h + lh * 1.05
        s.text(x, y, f"自动压缩线 850k · 剩余 {REMAIN}（{REMAIN_PCT}）", theme["muted"], size)
        y += lh * 1.25

        s.text(x, y, "上下文增长 · 近 16 步", theme["ink"], size, 600)
        y += lh
        s.text(x, y, "每步 = 该步实际发出的提示词 token", theme["faint"], size * 0.92)
        y += lh * 1.1
        chart_h = lh * 2.7
        axis = 52
        s.text(x, y + lh * 0.15, HIGH, theme["muted"], size * 0.88)
        s.text(x, y + chart_h + lh * 0.15, LOW, theme["muted"], size * 0.88)
        s.line(x + axis - 8, y - lh * 0.45, x + axis - 8, y + chart_h + lh * 0.3, theme["border"])
        s.polyline(spark_points(x + axis, y - lh * 0.2, w - axis, chart_h + lh * 0.2, SPARK),
                   theme["ramp"][0], 2)
        y += chart_h + lh * 1.0
        s.text(x, y, f"高 {HIGH} · 低 {LOW}", theme["muted"], size)
        y += lh * 1.1
        s.line(x, y, right, y, theme["border"])
        y += lh * 0.95

        s.text(x, y, "窗口构成 · 1m tokens", theme["ink"], size, 600)
        y += lh
        s.text(x, y, "面积 = token 数，灰色为未使用空间", theme["faint"], size * 0.92)
        y += lh * 1.15

        # Treemap mirrors the TUI: used share on the left (largest tile left, rest stacked),
        # remaining space on the right.
        map_h = lh * 5.8
        gap = 4
        used_w = w * 0.564
        aside_w = w - used_w - gap
        s.rect(x + used_w, y, aside_w, map_h, theme["empty"], 4)
        s.raw(
            f'<pattern id="dots{id(theme)}" width="15" height="15" patternUnits="userSpaceOnUse">'
            f'<circle cx="4" cy="4" r="1.15" fill="{theme["dot"]}"/>'
            f'<circle cx="11" cy="11" r="1.15" fill="{theme["dot"]}"/></pattern>'
        )
        s.rect(x + used_w + 7, y + 7, aside_w - 14, map_h - 14, f'url(#dots{id(theme)})')
        s.text(x + used_w + 10, y + lh * 0.95, "剩余空间", theme["muted"], size)
        s.text(x + used_w + 10, y + lh * 1.8, f"{REMAIN} · {REMAIN_PCT}", theme["faint"], size * 0.9)

        left_w = used_w * 0.445
        s.rect(x, y, left_w - gap, map_h - gap, tint(theme["bg"], theme["ramp"][0], 0.22), 4)
        s.text(x + 7, y + lh * 0.92, "Shell 输出", tint(theme["ramp"][0], theme["ink"], 0.75), size)
        s.text(x + 7, y + lh * 1.75, "250.8k 44%", tint(theme["ramp"][0], theme["ink"], 0.6), size * 0.9)

        rx = x + left_w
        rw = used_w - left_w
        rest_total = 171 + 82.6 + 59.2
        h1 = map_h * 171 / rest_total
        h2 = map_h * 82.6 / rest_total
        s.rect(rx, y, rw - gap, h1 - gap, tint(theme["bg"], theme["ramp"][1], 0.22), 4)
        s.text(rx + 7, y + lh * 0.85, "模型推理", tint(theme["ramp"][1], theme["ink"], 0.75), size * 0.96)
        s.text(rx + 7, y + lh * 1.58, "171k 30%", tint(theme["ramp"][1], theme["ink"], 0.6), size * 0.86)
        s.rect(rx, y + h1, rw - gap, h2 - gap, tint(theme["bg"], theme["ramp"][2], 0.22), 4)
        s.text(rx + 7, y + h1 + lh * 0.62, "其他", tint(theme["ramp"][2], theme["ink"], 0.75), size * 0.88)
        s.text(rx + 7, y + h1 + lh * 1.2, "82.6k 15%", tint(theme["ramp"][2], theme["ink"], 0.6), size * 0.8)
        h3 = map_h - h1 - h2
        s.rect(rx, y + h1 + h2, rw - gap, h3 - gap, tint(theme["bg"], theme["ramp"][3], 0.22), 4)
        s.text(rx + 7, y + h1 + h2 + (h3 - gap) / 2 + 4, "Code Mode  59.2k 11%",
               tint(theme["ramp"][3], theme["ink"], 0.75), size * 0.8)
        y += map_h + lh * 1.05

        items = [("Shell 输出", "250.8k", 0), ("模型推理", "171k", 1),
                 ("其他", "82.6k", 2), ("Code Mode", "59.2k", 3), ("剩余", "436.4k", None)]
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
        for line in ("新增输入 4.2m · 输出 237.3k · 推理 344.5k",
                     "缓存读 132.9m · 缓存写 0 · 未命中 12 次",
                     "缓存命中 96.9%（最近一次 99.8%）",
                     "23 轮 · 606 步 · 194.3 tok/s",
                     "压缩 2 次 · 当前已压缩"):
            s.text(x, y, line, theme["muted"], size * 0.95)
            y += lh * 0.95
        y += lh * 0.12
        s.text(x, y, "OpenCode Go 官方额度 · Personal", theme["ink"], size * 0.95, 600)
        y += lh * 0.95
        y = quota_rows(s, x, y, [
            ("5 小时", 9, 1, "已用 9% · 剩 91% · 今天 11:47 重置"),
            ("本周", 43, 5, "已用 43% · 剩 57% · 12月28日 08:00 重置"),
            ("本月", 44, 5, "已用 44% · 剩 56% · 2027年1月16日 15:35 重置"),
        ], theme, size * 0.95, lh * 0.95, label_cells=7, bar_cells=12)
        y += lh * 0.3
        s.text(x, y, "说明 · 缓存命中 = 缓存读 / 全部输入 · 构成按估算占比折算", theme["faint"], size * 0.88)
        y += lh * 0.9
        s.text(x, y, "说明 · 速率 = (输出+推理) / 生成耗时（不含工具时间）", theme["faint"], size * 0.88)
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
    s.runs(sx, sy, [("上下文 ", theme["ink"], 600), ("56.4%", theme["green"], 600),
                    (" · ", theme["faint"], 400), ("健康", theme["green"], 600)], 15)
    s.text(sx, sy + 24, "563.6k / 1m tokens", theme["muted"], 13.5)

    ch = 84
    ctop = sy + 44
    s.text(sx, ctop + 12, HIGH, theme["muted"], 12.5)
    s.text(sx, ctop + ch, LOW, theme["muted"], 12.5)
    s.line(sx + 54, ctop - 4, sx + 54, ctop + ch + 6, theme["border"])
    s.polyline(spark_points(sx + 62, ctop, 286, ch, SPARK), theme["ramp"][0], 2.4)
    s.text(sx, ctop + ch + 28, f"近16步 · 高 {HIGH} 低 {LOW}", theme["muted"], 12.5)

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
    for line in ("剩余 436.4k · 43.6% 可用", "缓存命中 96.9% · 读 132.9m"):
        s.text(sx, ly + 4, line, theme["muted"], 13)
        ly += 20
    ly = quota_rows(s, sx, ly + 4, [("Go 5h", 9, 1, ""), ("Go 周", 43, 4, ""), ("Go 月", 44, 4, "")],
                    theme, 13, 20)
    s.text(sx, ly + 4, "23 轮 · 606 步 · 194 tok/s", theme["muted"], 13)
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
