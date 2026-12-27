import { DOMParser, type Element } from "@xmldom/xmldom"
import { Surface } from "./canvas.js"
import { parseColor, withAlpha, type Color } from "./color.js"
import { Font, type Typeface } from "./font.js"
import { clamp, Matrix, rect, type Point, type Rect } from "./geometry.js"
import type { Image } from "./image.js"
import { Paint, Shader, type TileMode } from "./paint.js"
import { Path } from "./path.js"

export interface SVGOptions {
  width?: number
  height?: number
  scale?: number
  background?: Color
  typeface?: Typeface
}
type Style = Record<string, string>
const inherited = [
  "color",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-opacity",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "font-size",
  "text-anchor",
  "visibility",
]
const numberPattern = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi

function numbers(s: string) {
  if (s.replace(numberPattern, "").replace(/[\s,]/g, "")) throw new SyntaxError(`Invalid number list ${s}`)
  const values = (s.match(numberPattern) ?? []).map(Number)
  if (!values.every(Number.isFinite)) throw new RangeError("Expected finite SVG values")
  return values
}
function length(s: string | null | undefined, fallback = 0, base = 1) {
  if (s == null) return fallback
  const v = s.trim()
  const n = v.endsWith("%") ? (Number(v.slice(0, -1)) * base) / 100 : Number(v.replace(/px$/, ""))
  if (!v || !Number.isFinite(n)) throw new SyntaxError(`Invalid SVG length ${s}`)
  return n
}
function transform(s: string | null) {
  let m = Matrix.identity
  if (!s) return m
  const rest = s.replace(/([A-Za-z]+)\s*\(([^()]*)\)/g, (_whole, op: string, args: string) => {
    const v = numbers(args),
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
function style(el: Element, parent: Style) {
  const out: Style = Object.create(null)
  for (const k of inherited) if (parent[k] != null) out[k] = parent[k]
  for (const attr of Array.from(el.attributes)) if (attr.value !== "inherit") out[attr.name] = attr.value
  for (const entry of (out.style ?? "").split(";")) {
    const i = entry.indexOf(":")
    if (i > 0) out[entry.slice(0, i).trim()] = entry.slice(i + 1).trim()
  }
  return out
}
function alpha(c: string, opacity: number) {
  const value = parseColor(c)
  return withAlpha(value, (value >>> 24) * clamp(opacity))
}
function viewport(box: Rect, width: number, height: number, aspect: string) {
  let sx = width / (box.right - box.left),
    sy = height / (box.bottom - box.top),
    x = 0,
    y = 0
  if (aspect !== "none") {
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

/** Render a static SVG drawing with local paint servers and explicit font data. */
export function renderSVG(source: string, options: SVGOptions = {}): Image {
  if (/<!DOCTYPE/i.test(source)) throw new SyntaxError("Expected standalone SVG markup")
  const doc = new DOMParser({
    onError: (_level, message) => {
      throw new SyntaxError(message)
    },
  }).parseFromString(source, "image/svg+xml")
  const root = doc.documentElement
  if (!root || root.localName !== "svg") throw new SyntaxError("Expected an svg root element")
  const view = root.getAttribute("viewBox"),
    v = view ? numbers(view) : null
  if (v && (v.length !== 4 || v[2] <= 0 || v[3] <= 0)) throw new RangeError("Invalid SVG viewBox")
  const naturalW = length(root.getAttribute("width"), v?.[2] ?? 300, v?.[2] ?? 300)
  const naturalH = length(root.getAttribute("height"), v?.[3] ?? 150, v?.[3] ?? 150)
  const scale = options.scale ?? 1
  if (naturalW <= 0 || naturalH <= 0 || scale <= 0)
    throw new RangeError("Expected positive SVG dimensions and scale")
  const w = Math.round(
    scale * (options.width ?? (options.height ? (options.height * naturalW) / naturalH : naturalW)),
  )
  const h = Math.round(
    scale * (options.height ?? (options.width ? (options.width * naturalH) / naturalW : naturalH)),
  )
  const vw = v?.[2] ?? naturalW,
    vh = v?.[3] ?? naturalH,
    diag = Math.hypot(vw, vh) * Math.SQRT1_2
  const surface = new Surface(w, h),
    canvas = surface.getCanvas()
  if (options.background !== undefined) canvas.clear(options.background)
  canvas.concat(
    viewport(
      rect(v?.[0] ?? 0, v?.[1] ?? 0, vw, vh),
      w,
      h,
      root.getAttribute("preserveAspectRatio") ?? "xMidYMid meet",
    ),
  )
  const byId = new Map<string, Element>()
  for (const el of Array.from(doc.getElementsByTagName("*"))) {
    const id = el.getAttribute("id")
    if (id) byId.set(id, el)
  }
  function reference(id: string) {
    const match = /^(?:url\(\s*#([^\s)]+)\s*\)|#([^\s]+))$/.exec(id)
    const el = match && byId.get(match[1] ?? match[2])
    if (!el) throw new SyntaxError(`Unknown local SVG reference ${id}`)
    return el
  }
  function shape(el: Element, s: Style) {
    const path = new Path(),
      x = length(s.x, 0, vw),
      y = length(s.y, 0, vh)
    const cx = length(s.cx, 0, vw),
      cy = length(s.cy, 0, vh)
    switch (el.localName) {
      case "path":
        return Path.fromSVGString(s.d ?? "")
      case "circle":
        return path.addCircle(cx, cy, length(s.r, 0, diag))
      case "ellipse": {
        const rx = length(s.rx, 0, vw),
          ry = length(s.ry, 0, vh)
        return path.addOval(rect(cx - rx, cy - ry, 2 * rx, 2 * ry))
      }
      case "rect": {
        const r = rect(x, y, length(s.width, 0, vw), length(s.height, 0, vh))
        return path.addRoundRect(r, length(s.rx ?? s.ry, 0, vw), length(s.ry ?? s.rx, 0, vh))
      }
      case "line":
        return path
          .moveTo(length(s.x1, 0, vw), length(s.y1, 0, vh))
          .lineTo(length(s.x2, 0, vw), length(s.y2, 0, vh))
      case "polygon":
      case "polyline": {
        const n = numbers(s.points ?? ""),
          points: Point[] = []
        if (n.length % 2) throw new SyntaxError("Expected coordinate pairs")
        for (let i = 0; i < n.length; i += 2) points.push([n[i], n[i + 1]])
        return path.addPoly(points, el.localName === "polygon")
      }
      case "text": {
        if (!options.typeface) throw new Error("Provide a typeface for SVG text")
        const font = new Font(options.typeface, length(s["font-size"], 16)),
          text = el.textContent ?? ""
        const shift = s["text-anchor"] === "middle" ? 0.5 : s["text-anchor"] === "end" ? 1 : 0
        return font.getPath(text, x - shift * font.measureText(text), y)
      }
      default:
        throw new SyntaxError(`Unsupported SVG element <${el.tagName}>`)
    }
  }
  function gradient(el: Element, path: Path) {
    const box = path.computeTightBounds(),
      attr = (k: string) => el.getAttribute(k)
    const local = attr("gradientUnits") !== "userSpaceOnUse"
    const x = local ? 1 : vw,
      y = local ? 1 : vh
    const bbox = local
      ? new Matrix(box.right - box.left, 0, 0, box.bottom - box.top, box.left, box.top)
      : Matrix.identity
    const matrix = bbox.concat(transform(attr("gradientTransform")))
    if (!matrix.invert()) return new Shader(() => 0)
    const colors: number[] = [],
      positions: number[] = []
    for (const stop of Array.from(el.children)) {
      if (stop.localName !== "stop") continue
      const s = style(stop, {})
      positions.push(clamp(length(s.offset), positions.at(-1) ?? 0))
      colors.push(alpha(s["stop-color"] ?? "black", length(s["stop-opacity"], 1)))
    }
    if (!colors.length) return new Shader(() => 0)
    if (colors.length === 1) return new Shader(() => colors[0])
    const spread = attr("spreadMethod")
    const tileMode: TileMode = spread === "reflect" ? "mirror" : spread === "repeat" ? "repeat" : "clamp"
    const opts = { positions, tileMode, localMatrix: matrix }
    if (el.localName === "linearGradient")
      return Shader.linearGradient(
        [length(attr("x1"), 0, x), length(attr("y1"), 0, y)],
        [length(attr("x2"), x, x), length(attr("y2"), 0, y)],
        colors,
        opts,
      )
    if (el.localName === "radialGradient")
      return Shader.radialGradient(
        [length(attr("cx"), x / 2, x), length(attr("cy"), y / 2, y)],
        length(attr("r"), (local ? 1 : diag) / 2, local ? 1 : diag),
        colors,
        opts,
      )
    throw new SyntaxError("Expected a gradient")
  }
  function drawShape(path: Path, s: Style) {
    if (s["fill-rule"] === "evenodd") path.setFillType("evenOdd")
    for (const key of ["fill", "stroke"] as const) {
      let value = s[key] ?? (key === "fill" ? "black" : "none")
      if (value === "none") continue
      if (value === "currentColor") value = s.color ?? "black"
      const opacity = clamp(length(s[key + "-opacity"], 1))
      const p = new Paint({ style: key, antiAlias: true })
      if (value.startsWith("url(")) p.setShader(gradient(reference(value), path)).setAlphaf(opacity)
      else p.setColor(alpha(value, opacity))
      if (key === "stroke") {
        const width = length(s["stroke-width"], 1, diag)
        if (width <= 0) continue
        p.setStrokeWidth(width).setStrokeMiter(length(s["stroke-miterlimit"], 4))
        const cap = s["stroke-linecap"],
          join = s["stroke-linejoin"]
        if (cap === "round" || cap === "square") p.setStrokeCap(cap)
        if (join === "round" || join === "bevel") p.setStrokeJoin(join)
        if (s["stroke-dasharray"] && s["stroke-dasharray"] !== "none") {
          const values = numbers(s["stroke-dasharray"])
          p.setDash(values.length % 2 ? values.concat(values) : values, length(s["stroke-dashoffset"]))
        }
      }
      canvas.drawPath(path, p)
    }
  }
  let visits = 0
  function render(el: Element, parent: Style, depth: number) {
    if (depth > 128 || ++visits > 100_000) throw new RangeError("Excessive SVG nesting or references")
    const name = el.localName
    if (
      ["title", "desc", "metadata", "defs", "linearGradient", "radialGradient", "clipPath"].includes(
        name ?? "",
      )
    )
      return
    const s = style(el, parent)
    if (s.display === "none" || s.visibility === "hidden") return
    canvas.withSave(() => {
      canvas.concat(transform(s.transform))
      if (s["clip-path"] && s["clip-path"] !== "none") {
        const clip = reference(s["clip-path"])
        if (clip.localName !== "clipPath") throw new SyntaxError("Expected a clipPath")
        const path = new Path()
        for (const child of Array.from(clip.children))
          path.addPath(shape(child, style(child, {})), transform(child.getAttribute("transform")))
        canvas.clipPath(path.transform(transform(clip.getAttribute("transform"))), "intersect", true)
      }
      const opacity = clamp(length(s.opacity, 1))
      if (!opacity) return
      if (opacity < 1) canvas.saveLayerAlpha(Math.round(opacity * 255))
      if (el === root || name === "g") {
        for (const child of Array.from(el.children)) render(child, s, depth + 1)
      } else if (name === "use") {
        canvas.translate(length(s.x, 0, vw), length(s.y, 0, vh))
        render(reference(s.href ?? s["xlink:href"]), s, depth + 1)
      } else drawShape(shape(el, s), s)
    })
  }
  render(root, {}, 0)
  return surface.makeImageSnapshot()
}
