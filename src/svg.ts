import { DOMParser, type Element } from "@xmldom/xmldom"
import { Surface } from "./canvas.js"
import { parseColor, withAlpha, type Color } from "./color.js"
import type { Typeface } from "./font.js"
import { clamp, Matrix, rect, type Point, type Rect } from "./geometry.js"
import type { Image } from "./image.js"
import { Paint, Shader, type TileMode } from "./paint.js"
import { Path } from "./path.js"
import { Picture } from "./picture.js"
import type { DrawingContext } from "./drawing.js"
import { textPath, textRuns } from "./svg-text.js"
import { svgStyles, type SVGStyle as Style } from "./svg-style.js"

export interface SVGOptions {
  width?: number
  height?: number
  scale?: number
  background?: Color
  typeface?: Typeface
}
export interface SVGScene {
  readonly width: number
  readonly height: number
  readonly viewBox: Rect | null
  readonly hasText: boolean
  render(options?: SVGOptions): Image
  toPicture(options?: SVGOptions): Picture
  draw(canvas: DrawingContext, options?: SVGOptions): void
}

const numberPattern = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi

function numbers(s: string) {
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
function length(s: string | null | undefined, fallback = 0, base = 1, em = 16) {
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
function transform(s: string | null) {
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
function alpha(c: string, opacity: number) {
  const value = parseColor(c)
  return withAlpha(value, (value >>> 24) * clamp(opacity))
}
function viewport(box: Rect, width: number, height: number, aspect: string) {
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

function viewBox(el: Element) {
  const view = el.getAttribute("viewBox")
  if (view === null) return null
  const v = numbers(view)
  if (v.length !== 4 || v[2] <= 0 || v[3] <= 0) throw new RangeError("Invalid SVG viewBox")
  return v
}

function children(el: Element): Element[] {
  return Array.from(el.children)
}

/** Compile a static, local-reference-only drawing for repeated raster and vector playback. */
export function compileSVG(source: string): SVGScene {
  if (source.length > 8 * 1024 * 1024) throw new RangeError("SVG markup exceeds 8 Mi characters")
  if (/<!DOCTYPE/i.test(source)) throw new SyntaxError("Expected standalone SVG markup")
  const doc = new DOMParser({
    onError: (_level, message) => {
      throw new SyntaxError(message)
    },
  }).parseFromString(source, "image/svg+xml")
  const root = doc.documentElement
  if (!root || root.localName !== "svg") throw new SyntaxError("Expected an svg root element")
  const byId = new Map<string, Element>()
  const stylesheets: string[] = []
  let hasText = false,
    nodes = 0
  function index(el: Element, depth: number) {
    if (depth > 128 || ++nodes > 25000) throw new RangeError("Excessive SVG nesting or element count")
    const id = el.getAttribute("id")
    if (id && !byId.has(id)) byId.set(id, el)
    switch (el.localName) {
      case "script":
      case "foreignObject":
      case "image":
        throw new SyntaxError("Unsupported SVG element <" + el.tagName + ">")
      case "text":
        hasText = true
        break
      case "style":
        stylesheets.push(el.textContent ?? "")
        break
    }
    for (const child of children(el)) index(child, depth + 1)
  }
  index(root, 0)
  const cascade = svgStyles(stylesheets)
  function style(el: Element, parent: Style) {
    const computed = cascade(el, parent)
    const size = computed["font-size"]
    if (size && size !== parent["font-size"]) {
      const base = Number(parent["font-size"] ?? 16)
      computed["font-size"] = String(length(size, 16, base, base))
    }
    if (computed.color?.toLowerCase() === "currentcolor") computed.color = parent.color ?? "black"
    return computed
  }
  // Gradients and clips inherit from their definition tree. Keep this cache
  // separate from the style of each <use> instance.
  const sourceStyles = new WeakMap<Element, Style>()
  function sourceStyle(el: Element): Style {
    const cached = sourceStyles.get(el)
    if (cached) return cached
    const parent = el.parentNode
    const computed = style(el, parent?.nodeType === 1 ? sourceStyle(parent as Element) : {})
    sourceStyles.set(el, computed)
    return computed
  }
  const rootStyle = sourceStyle(root)
  const v = viewBox(root)
  const widthAttr = rootStyle.width === "auto" ? undefined : rootStyle.width
  const heightAttr = rootStyle.height === "auto" ? undefined : rootStyle.height
  let naturalW = length(widthAttr, v?.[2] ?? 300, v?.[2] ?? 300)
  let naturalH = length(heightAttr, v?.[3] ?? 150, v?.[3] ?? 150)
  if (v && widthAttr && !heightAttr) naturalH = (naturalW * v[3]) / v[2]
  if (v && heightAttr && !widthAttr) naturalW = (naturalH * v[2]) / v[3]
  if (![naturalW, naturalH].every((n) => n > 0 && Number.isFinite(n)))
    throw new RangeError("Expected positive SVG dimensions")
  const box = rect(v?.[0] ?? 0, v?.[1] ?? 0, v?.[2] ?? naturalW, v?.[3] ?? naturalH)
  function dimensions(options: SVGOptions, round = false) {
    const scale = options.scale ?? 1
    const w =
      scale *
      (options.width ?? (options.height === undefined ? naturalW : (options.height * naturalW) / naturalH))
    const h =
      scale *
      (options.height ?? (options.width === undefined ? naturalH : (options.width * naturalH) / naturalW))
    if (![w, h, scale].every((n) => n > 0 && Number.isFinite(n)))
      throw new RangeError("Expected positive SVG dimensions and scale")
    if (round && Math.max(1, Math.round(w)) * Math.max(1, Math.round(h)) > 16 * 1024 * 1024)
      throw new RangeError("SVG raster exceeds 16 megapixels")
    return round ? [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))] : [w, h]
  }
  function reference(id: string) {
    const match = /^(?:url\(\s*["']?#([^\s)"']+)["']?\s*\)|#([^\s]+))$/.exec(id)
    const el = match && byId.get(match[1] ?? match[2])
    if (!el) throw new SyntaxError("Unknown local SVG reference " + id)
    return el
  }
  function draw(canvas: DrawingContext, options: SVGOptions, w: number, h: number) {
    let vw = v?.[2] ?? naturalW,
      vh = v?.[3] ?? naturalH,
      diag = Math.hypot(vw, vh) * Math.SQRT1_2
    let visits = 0,
      verbs = 0,
      characters = 0,
      work = 0,
      layerPixels = 0
    function visit(depth: number) {
      if (depth > 128 || ++visits > 100_000) throw new RangeError("Excessive SVG nesting or references")
    }
    function account(path: Path) {
      if ((verbs += path.countVerbs()) > 500_000) throw new RangeError("Excessive SVG geometry")
      return path
    }
    function text(el: Element, s: Style) {
      return textRuns(el, s, {
        typeface: options.typeface,
        width: vw,
        height: vh,
        style,
        length,
        visit,
        count(n) {
          if ((characters += n) > 32768) throw new RangeError("Excessive SVG text")
        },
      })
    }
    function shape(el: Element, s: Style) {
      const path = new Path(),
        x = length(s.x, 0, vw),
        y = length(s.y, 0, vh)
      const cx = length(s.cx, 0, vw),
        cy = length(s.cy, 0, vh)
      switch (el.localName) {
        case "path":
          if ((work += (s.d ?? "").length) > 4 * 1024 * 1024) throw new RangeError("Excessive SVG path data")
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
          if ((work += (s.points ?? "").length) > 4 * 1024 * 1024)
            throw new RangeError("Excessive SVG point data")
          const n = numbers(s.points ?? ""),
            points: Point[] = []
          if (n.length % 2) throw new SyntaxError("Expected coordinate pairs")
          for (let i = 0; i < n.length; i += 2) points.push([n[i], n[i + 1]])
          return path.addPoly(points, el.localName === "polygon")
        }
        case "text":
          return textPath(text(el, s))
        default:
          throw new SyntaxError(`Unsupported SVG element <${el.tagName}>`)
      }
    }
    function gradient(el: Element, path: Path) {
      const box = path.computeTightBounds()
      const chain: Element[] = []
      let next: Element | undefined = el
      while (next) {
        visit(chain.length)
        if (chain.includes(next)) throw new RangeError("Circular SVG gradient reference")
        if (next.localName !== "linearGradient" && next.localName !== "radialGradient")
          throw new SyntaxError("Expected a gradient")
        chain.push(next)
        const href: string | null = next.getAttribute("href") ?? next.getAttribute("xlink:href")
        next = href ? reference(href) : undefined
      }
      const attr = (k: string) => chain.find((item) => item.hasAttribute(k))?.getAttribute(k) ?? null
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
      const owner = chain.find((item) => children(item).some((child) => child.localName === "stop"))
      if (!owner) return new Shader(() => 0)
      const gradientStyle = sourceStyle(owner)
      for (const stop of children(owner)) {
        if (stop.localName !== "stop") continue
        visit(0)
        if (colors.length >= 1024) throw new RangeError("Excessive SVG gradient stops")
        const s = style(stop, gradientStyle)
        positions.push(clamp(length(s.offset), positions.at(-1) ?? 0))
        colors.push(
          alpha(
            s["stop-color"]?.toLowerCase() === "currentcolor"
              ? (s.color ?? "black")
              : (s["stop-color"] ?? "black"),
            length(s["stop-opacity"], 1),
          ),
        )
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
    function drawShape(path: Path, s: Style, opacityMultiplier: number) {
      if (s["fill-rule"] === "evenodd") path.setFillType("evenOdd")
      for (const key of ["fill", "stroke"] as const) {
        let value = s[key] ?? (key === "fill" ? "black" : "none")
        if (value === "none") continue
        if (value.toLowerCase() === "currentcolor") value = s.color ?? "black"
        const opacity = opacityMultiplier * clamp(length(s[key + "-opacity"], 1))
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
            const values = s["stroke-dasharray"]
              .trim()
              .split(/[\s,]+/)
              .map((n) => length(n, 0, diag))
            if (values.some((n) => n < 0)) throw new RangeError("Expected nonnegative SVG dash intervals")
            if (values.some((n) => n > 0)) {
              // Preserve zero-length round dashes as dots with Skia’s positive dash intervals.
              for (let i = 0; i < values.length; i++) if (!values[i]) values[i] = 0.000001
              p.setDash(
                values.length % 2 ? values.concat(values) : values,
                length(s["stroke-dashoffset"], 0, diag),
              )
            }
          }
        }
        canvas.drawPath(path, p)
      }
    }
    function clipPath(el: Element, target: Path | undefined, depth: number) {
      if (el.localName !== "clipPath") throw new SyntaxError("Expected a clipPath")
      const path = new Path()
      let matrix = Matrix.identity
      const previous = [vw, vh, diag]
      if (el.getAttribute("clipPathUnits") === "objectBoundingBox") {
        if (!target) throw new SyntaxError("Object bounding box clips require a shape")
        const b = target.computeTightBounds()
        matrix = new Matrix(b.right - b.left, 0, 0, b.bottom - b.top, b.left, b.top)
        vw = vh = diag = 1
      }
      function append(child: Element, parent: Style | undefined, matrix: Matrix, depth: number) {
        visit(depth)
        const s = parent ? style(child, parent) : sourceStyle(child)
        if (s.display === "none") return
        let m = matrix.concat(transform(s.transform))
        if (child.localName === "use") {
          m = m.concat(Matrix.translate(length(s.x, 0, vw), length(s.y, 0, vh)))
          append(reference(s.href ?? s["xlink:href"]), s, m, depth + 1)
        } else if (child.localName === "g" || child === el) {
          for (const item of children(child)) append(item, s, m, depth + 1)
        } else if (s.visibility !== "hidden") {
          if (s["clip-rule"] === "evenodd") path.setFillType("evenOdd")
          path.addPath(account(shape(child, s)), m)
        }
      }
      append(el, undefined, matrix, depth)
      ;[vw, vh, diag] = previous
      canvas.clipPath(path, "intersect", true)
    }
    function render(el: Element, parent: Style, depth: number, instance?: Style) {
      visit(depth)
      const name = el.localName ?? ""
      if (
        [
          "title",
          "desc",
          "metadata",
          "defs",
          "style",
          "linearGradient",
          "radialGradient",
          "clipPath",
        ].includes(name) ||
        (name === "symbol" && !instance)
      )
        return
      const s = style(el, parent)
      if (s.display === "none") return
      const opacity = clamp(length(s.opacity, 1))
      if (!opacity) return
      const container = ["g", "a", "svg", "symbol", "use"].includes(name)
      if (!container && name !== "text" && (s.visibility === "hidden" || s.visibility === "collapse")) return
      const previous = [vw, vh, diag]
      canvas.withSave(() => {
        const m = transform(s.transform)
        if (!m.invert()) return
        canvas.concat(m)
        if (el !== root && (name === "svg" || name === "symbol")) {
          const width = length(instance?.width ?? s.width, vw, vw)
          const height = length(instance?.height ?? s.height, vh, vh)
          if (width <= 0 || height <= 0) return
          canvas.translate(length(s.x, 0, vw), length(s.y, 0, vh))
          if (s.overflow !== "visible") canvas.clipRect(rect(0, 0, width, height))
          const view = viewBox(el)
          vw = view?.[2] ?? width
          vh = view?.[3] ?? height
          diag = Math.hypot(vw, vh) * Math.SQRT1_2
          if (view)
            canvas.concat(
              viewport(
                rect(view[0], view[1], vw, vh),
                width,
                height,
                s.preserveAspectRatio ?? "xMidYMid meet",
              ),
            )
        }
        const runs = name === "text" ? text(el, s) : null
        const path = container ? undefined : account(runs ? textPath(runs) : shape(el, s))
        if (path?.isEmpty()) return
        if (s["clip-path"] && s["clip-path"] !== "none") clipPath(reference(s["clip-path"]), path, depth + 1)
        const layer =
          opacity < 1 &&
          (container || (runs?.length ?? 0) > 1 || (s.fill !== "none" && !!s.stroke && s.stroke !== "none"))
        if (layer) {
          if ((layerPixels += w * h) > 32 * 1024 * 1024) throw new RangeError("Excessive SVG layer area")
          canvas.saveLayerAlpha(Math.round(opacity * 255))
        }
        if (name === "use") {
          canvas.translate(length(s.x, 0, vw), length(s.y, 0, vh))
          render(reference(s.href ?? s["xlink:href"]), s, depth + 1, s)
        } else if (runs) {
          for (const run of runs) drawShape(run.path, run.style, run.opacity * (layer ? 1 : opacity))
        } else if (path) drawShape(path, s, layer ? 1 : opacity)
        else for (const child of children(el)) render(child, s, depth + 1)
      })
      ;[vw, vh, diag] = previous
    }
    canvas.withSave(() => {
      const bounds = rect(0, 0, w, h)
      canvas.clipRect(bounds)
      if (options.background !== undefined) canvas.drawRect(bounds, { color: options.background })
      canvas.concat(viewport(box, w, h, rootStyle.preserveAspectRatio ?? "xMidYMid meet"))
      render(root!, {}, 0)
    })
  }
  return Object.freeze({
    width: naturalW,
    height: naturalH,
    viewBox: v ? Object.freeze(box) : null,
    hasText,
    render(options: SVGOptions = {}) {
      const [w, h] = dimensions(options, true)
      const surface = new Surface(w, h)
      draw(surface.getCanvas(), options, w, h)
      return surface.makeImageSnapshot()
    },
    toPicture(options: SVGOptions = {}) {
      const [w, h] = dimensions(options)
      return Picture.record(rect(0, 0, w, h), (canvas) => draw(canvas, options, w, h))
    },
    draw(canvas: DrawingContext, options: SVGOptions = {}) {
      const [w, h] = dimensions(options)
      draw(canvas, options, w, h)
    },
  })
}

/** Render a static SVG drawing with local paint servers and explicit font data. */
export function renderSVG(source: string, options: SVGOptions = {}): Image {
  return compileSVG(source).render(options)
}
