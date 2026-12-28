import type { Element } from "@xmldom/xmldom"
import { Font, type Typeface } from "./font.js"
import { clamp, Matrix } from "./geometry.js"
import { Path } from "./path.js"
import type { SVGStyle } from "./svg-style.js"

interface TextRun {
  path: Path
  style: SVGStyle
  opacity: number
}
interface Layout {
  typeface?: Typeface
  width: number
  height: number
  length: (s: string | undefined, fallback?: number, base?: number, em?: number) => number
  style: (el: Element, parent: SVGStyle) => SVGStyle
  visit: (depth: number) => void
  count: (characters: number) => void
}

/** Each absolute position starts a text chunk. Anchors apply to the combined advance of its runs. */
export function textRuns(el: Element, s: SVGStyle, layout: Layout) {
  const { typeface, width, height, length, style, visit, count } = layout
  if (!typeface) throw new Error("Provide a typeface for SVG text")
  const runs: TextRun[] = []
  let x = 0,
    y = 0,
    first = 0,
    origin = 0,
    anchor = 0,
    space = false
  function finish() {
    const offset = -anchor * (x - origin)
    if (offset) for (let i = first; i < runs.length; i++) runs[i].path.transform(Matrix.translate(offset, 0))
    first = runs.length
  }
  function collect(node: Element, s: SVGStyle, depth: number, opacity: number) {
    if (s.display === "none") return
    const size = length(s["font-size"], 16)
    if (size <= 0) return
    const font = new Font(typeface!, size)
    if (!depth || s.x != null || s.y != null) {
      finish()
      x = length(s.x, x, width, size)
      y = length(s.y, y, height, size)
      origin = x
      anchor = s["text-anchor"] === "middle" ? 0.5 : s["text-anchor"] === "end" ? 1 : 0
      space = false
    }
    x += length(s.dx, 0, width, size)
    y += length(s.dy, 0, height, size)
    const gap = s["letter-spacing"] === "normal" ? 0 : length(s["letter-spacing"], 0, 1, size)
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1) {
        const span = child as Element
        if (span.localName === "tspan" || span.localName === "a") {
          visit(depth + 1)
          const attrs = style(span, s)
          collect(span, attrs, depth + 1, opacity * clamp(length(attrs.opacity, 1)))
        }
        continue
      }
      if (child.nodeType !== 3 && child.nodeType !== 4) continue
      let text = child.nodeValue ?? ""
      count(text.length)
      if (s["xml:space"] !== "preserve") {
        text = text.replace(/[ \r\n\t]+/g, " ")
        const leading = space || text.startsWith(" ")
        space = text.endsWith(" ")
        text = text.replace(/^ | $/g, "")
        if (!text) continue
        if (leading && runs.length > first) text = " " + text
      }
      let path: Path
      if (gap) {
        path = new Path()
        for (const glyph of text) {
          path.addPath(font.getPath(glyph, x, y))
          x += font.measureText(glyph) + gap
        }
      } else {
        path = font.getPath(text, x, y)
        x += font.measureText(text)
      }
      if (s.visibility !== "hidden" && s.visibility !== "collapse") runs.push({ path, style: s, opacity })
    }
  }
  collect(el, s, 0, 1)
  finish()
  return runs
}

export function textPath(runs: TextRun[]) {
  if (runs.length === 1) return runs[0].path
  const path = new Path()
  for (const run of runs) path.addPath(run.path)
  return path
}
