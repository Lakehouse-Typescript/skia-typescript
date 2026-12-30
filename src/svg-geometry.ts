import type { Element } from "@xmldom/xmldom"
import { parseColor, withAlpha } from "./color.js"
import { clamp, Matrix, type Rect } from "./geometry.js"

const numberPattern = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi

export function numbers(s: string) {
  if (s.replace(numberPattern, "").replace(/[\s,]/g, "")) throw new SyntaxError(`Invalid number list ${s}`)
  const values = (s.match(numberPattern) ?? []).map(Number)
  if (!values.every(Number.isFinite)) throw new RangeError("Expected finite SVG values")
  return values
}
const units: Record<string, number> = {
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  rem: 16,
}
export function length(s: string | null | undefined, fallback = 0, base = 1, em = 16) {
  if (s == null) return fallback
  const v = s.trim()
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|px|pt|pc|in|cm|mm|q|em|rem|ex)?$/i.exec(v)
  const unit = match?.[2]?.toLowerCase()
  const n = match
    ? Number(match[1]) *
      (unit === "%" ? base / 100 : unit === "em" ? em : unit === "ex" ? em / 2 : (units[unit!] ?? 1))
    : NaN
  if (!v || !Number.isFinite(n)) throw new SyntaxError(`Invalid SVG length ${s}`)
  return n
}
export function transform(s: string | null) {
  let m = Matrix.identity
  if (!s || s === "none") return m
  const rest = s.replace(/([A-Za-z]+)\s*\(([^()]*)\)/g, (_whole, op: string, args: string) => {
    const v = numbers(args.replace(/(\d)(?:px|deg)\b/g, "$1")),
      [a, b, c, d, e, f] = v
    let next: Matrix | undefined
    switch (op) {
      case "translate":
        if (v.length === 1 || v.length === 2) next = Matrix.translate(a, b ?? 0)
        break
      case "scale":
        if (v.length === 1 || v.length === 2) next = Matrix.scale(a, b)
        break
      case "rotate":
        if (v.length === 1 || v.length === 3) next = Matrix.rotate(a, b, c)
        break
      case "matrix":
        if (v.length === 6) next = new Matrix(a, b, c, d, e, f)
        break
      case "skewX":
        if (v.length === 1) next = Matrix.skew(Math.tan((a * Math.PI) / 180), 0)
        break
      case "skewY":
        if (v.length === 1) next = Matrix.skew(0, Math.tan((a * Math.PI) / 180))
        break
    }
    if (!next) throw new SyntaxError(`Invalid SVG transform ${op}(${args})`)
    m = m.concat(next)
    return ""
  })
  if (rest.replace(/[,\s]/g, "")) throw new SyntaxError(`Invalid SVG transform ${s}`)
  return m
}
export function alpha(c: string, opacity: number) {
  const value = parseColor(c)
  return withAlpha(value, (value >>> 24) * clamp(opacity))
}
export function viewport(box: Rect, width: number, height: number, aspect: string) {
  let sx = width / (box.right - box.left),
    sy = height / (box.bottom - box.top),
    x = 0,
    y = 0
  aspect = aspect.trim().replace(/^defer\s+/, "")
  if (!/^none(?:\s+(?:meet|slice))?$/.test(aspect)) {
    if (!/^x(Min|Mid|Max)Y(Min|Mid|Max)(\s+(meet|slice))?$/.test(aspect))
      throw new SyntaxError("Invalid preserveAspectRatio")
    sx = sy = aspect.endsWith("slice") ? Math.max(sx, sy) : Math.min(sx, sy)
    x =
      (width - (box.right - box.left) * sx) *
      (aspect.includes("xMid") ? 0.5 : aspect.includes("xMax") ? 1 : 0)
    y =
      (height - (box.bottom - box.top) * sy) *
      (aspect.includes("YMid") ? 0.5 : aspect.includes("YMax") ? 1 : 0)
  }
  return new Matrix(sx, 0, 0, sy, x - box.left * sx, y - box.top * sy)
}

export function viewBox(el: Element) {
  const view = el.getAttribute("viewBox")
  if (view === null) return null
  const v = numbers(view)
  if (v.length !== 4 || v[2] <= 0 || v[3] <= 0) throw new RangeError("Invalid SVG viewBox")
  return v
}
