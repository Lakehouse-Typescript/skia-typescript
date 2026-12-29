import { blendModes, parseColor, unpack, withAlpha, type BlendMode, type Color } from "./color.js"
import { clamp, finite, lerp, Matrix, mod, type Point } from "./geometry.js"

export type TileMode = "clamp" | "repeat" | "mirror" | "decal"
export type PaintStyle = "fill" | "stroke" | "strokeAndFill"
export type StrokeCap = "butt" | "round" | "square"
export type StrokeJoin = "miter" | "round" | "bevel"
export interface Dash {
  intervals: readonly number[]
  phase?: number
}
/** A clamped gradient in local drawing coordinates, for vector backends. */
export interface LinearGradientInfo {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  readonly stops: readonly { readonly offset: number; readonly color: number }[]
}
export interface GradientOptions {
  positions?: readonly number[]
  tileMode?: TileMode
  localMatrix?: Matrix
}

export function tile(t: number, mode: TileMode): number {
  switch (mode) {
    case "clamp":
      return clamp(t)
    case "repeat":
      return mod(t, 1)
    case "mirror":
      return 1 - Math.abs(mod(t, 2) - 1)
    case "decal":
      return t < 0 || t > 1 ? NaN : t
  }
}

function gradient(
  colors: readonly Color[],
  options: GradientOptions,
  offset: (x: number, y: number) => number,
) {
  if (colors.length < 2) throw new RangeError("A gradient needs at least two colors")
  const stops = colors.map((c) => unpack(parseColor(c)))
  const pos = options.positions?.slice() ?? colors.map((_, i) => i / (colors.length - 1))
  if (pos.length !== colors.length || pos.some((t, i) => !(t >= 0 && t <= 1) || (i > 0 && t < pos[i - 1])))
    throw new RangeError("Expected one ordered position in [0, 1] for each color")
  const mode = options.tileMode ?? "clamp"
  const shader = new Shader((x, y) => {
    const t = tile(offset(x, y), mode)
    if (!Number.isFinite(t)) return 0
    // Narrow dense ramps first. At a hard edge the final coincident stop wins.
    let i = 0,
      end = pos.length
    while (end - i > 8) {
      const mid = Math.floor((i + end) / 2)
      if (pos[mid] <= t) i = mid
      else end = mid
    }
    while (i + 1 < end && pos[i + 1] <= t) i++
    const a = stops[i],
      b = stops[i + 1] ?? a
    const f = t <= pos[i] || i === pos.length - 1 ? 0 : (t - pos[i]) / (pos[i + 1] - pos[i])
    return (
      ((Math.round(lerp(a[3], b[3], f)) << 24) |
        (Math.round(lerp(a[0], b[0], f)) << 16) |
        (Math.round(lerp(a[1], b[1], f)) << 8) |
        Math.round(lerp(a[2], b[2], f))) >>>
      0
    )
  })
  return options.localMatrix ? shader.withLocalMatrix(options.localMatrix) : shader
}

export class Shader {
  #linear?: LinearGradientInfo
  get linearGradientInfo(): LinearGradientInfo | undefined {
    return this.#linear
  }
  /** Sample local coordinates and return a packed ARGB color. */
  constructor(readonly sample: (x: number, y: number) => number) {}
  withLocalMatrix(matrix: Matrix): Shader {
    const m = matrix.invert()
    if (!m) throw new RangeError("Expected an invertible shader matrix")
    const result = new Shader((x, y) => this.sample(m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty))
    if (this.#linear) {
      // Transform the gradient's normal by the inverse transpose. Mapping the
      // endpoints directly would rotate diagonal ramps under nonuniform scale.
      const { x1, y1, x2, y2, stops } = this.#linear
      const [x, y] = matrix.mapPoint([x1, y1])
      const dx = x2 - x1,
        dy = y2 - y1
      const nx = m.a * dx + m.b * dy,
        ny = m.c * dx + m.d * dy
      const scale = (dx * dx + dy * dy) / (nx * nx + ny * ny)
      if (Number.isFinite(scale))
        result.#linear = Object.freeze({ x1: x, y1: y, x2: x + nx * scale, y2: y + ny * scale, stops })
    }
    return result
  }
  static linearGradient(start: Point, end: Point, colors: readonly Color[], options: GradientOptions = {}) {
    finite(...start, ...end)
    const [x, y] = start,
      dx = end[0] - x,
      dy = end[1] - y,
      len = dx * dx + dy * dy
    const { localMatrix, ...settings } = options
    const shader = gradient(colors, settings, (u, v) => (len ? ((u - x) * dx + (v - y) * dy) / len : 1))
    if (len && (options.tileMode ?? "clamp") === "clamp") {
      const stops = colors.map((c, i) =>
        Object.freeze({ color: parseColor(c), offset: options.positions?.[i] ?? i / (colors.length - 1) }),
      )
      shader.#linear = Object.freeze({ x1: x, y1: y, x2: end[0], y2: end[1], stops: Object.freeze(stops) })
    }
    return localMatrix ? shader.withLocalMatrix(localMatrix) : shader
  }
  static radialGradient(
    center: Point,
    radius: number,
    colors: readonly Color[],
    options: GradientOptions = {},
  ) {
    finite(...center, radius)
    if (radius < 0) throw new RangeError("Expected a nonnegative radius")
    const [x, y] = center
    return gradient(colors, options, (u, v) => (radius ? Math.hypot(u - x, v - y) / radius : 1))
  }
  static sweepGradient(
    center: Point,
    colors: readonly Color[],
    options: GradientOptions & { startAngle?: number; endAngle?: number } = {},
  ) {
    const [x, y] = center,
      start = options.startAngle ?? 0,
      end = options.endAngle ?? 360
    finite(x, y, start, end)
    if (end <= start) throw new RangeError("Sweep end must follow start")
    return gradient(
      colors,
      options,
      (u, v) => (mod((Math.atan2(v - y, u - x) * 180) / Math.PI, 360) - start) / (end - start),
    )
  }
}

export class ColorFilter {
  constructor(readonly filter: (argb: number) => number) {}
  /** Four rows of RGBA coefficients with a normalized translation in column five. */
  static matrix(values: readonly number[]) {
    if (values.length !== 20) throw new RangeError("Expected 20 color matrix coefficients")
    finite(...values)
    const m = values.slice()
    return new ColorFilter((color) => {
      const [r, g, b, a] = unpack(color)
      const dot = (i: number) =>
        clamp(Math.round(m[i] * r + m[i + 1] * g + m[i + 2] * b + m[i + 3] * a + 255 * m[i + 4]), 0, 255)
      return ((dot(15) << 24) | (dot(0) << 16) | (dot(5) << 8) | dot(10)) >>> 0
    })
  }
}

export interface PaintOptions {
  color?: Color
  /** Overrides the color's alpha, in bytes. */
  alpha?: number
  style?: PaintStyle
  antiAlias?: boolean
  blendMode?: BlendMode
  strokeWidth?: number
  strokeCap?: StrokeCap
  strokeJoin?: StrokeJoin
  strokeMiter?: number
  dash?: Dash | null
  shader?: Shader | null
  colorFilter?: ColorFilter | null
}

export class Paint {
  color = 0xff000000
  style: PaintStyle = "fill"
  antiAlias = false
  blendMode: BlendMode = "srcOver"
  strokeWidth = 0
  strokeCap: StrokeCap = "butt"
  strokeJoin: StrokeJoin = "miter"
  strokeMiter = 4
  dash: Dash | null = null
  shader: Shader | null = null
  colorFilter: ColorFilter | null = null
  constructor(opts: PaintOptions = {}) {
    this.setColor(opts.color ?? this.color)
    if (opts.alpha !== undefined) this.setAlpha(opts.alpha)
    this.setStyle(opts.style ?? this.style).setAntiAlias(opts.antiAlias ?? this.antiAlias)
    this.setBlendMode(opts.blendMode ?? this.blendMode).setStrokeWidth(opts.strokeWidth ?? this.strokeWidth)
    this.setStrokeCap(opts.strokeCap ?? this.strokeCap).setStrokeJoin(opts.strokeJoin ?? this.strokeJoin)
    this.setStrokeMiter(opts.strokeMiter ?? this.strokeMiter)
    this.setShader(opts.shader ?? null).setColorFilter(opts.colorFilter ?? null)
    if (opts.dash) this.setDash(opts.dash.intervals, opts.dash.phase)
  }
  copy() {
    return new Paint(this)
  }
  setColor(color: Color) {
    this.color = parseColor(color)
    return this
  }
  getColor() {
    return this.color
  }
  setAlpha(a: number) {
    finite(a)
    this.color = withAlpha(this.color, a)
    return this
  }
  getAlpha() {
    return this.color >>> 24
  }
  setAlphaf(a: number) {
    return this.setAlpha(a * 255)
  }
  getAlphaf() {
    return this.getAlpha() / 255
  }
  setStyle(s: PaintStyle) {
    this.style = s
    return this
  }
  setAntiAlias(aa: boolean) {
    this.antiAlias = aa
    return this
  }
  setBlendMode(mode: BlendMode) {
    if (!blendModes.includes(mode)) throw new RangeError("Unknown blend mode")
    this.blendMode = mode
    return this
  }
  setStrokeWidth(width: number) {
    finite(width)
    if (width < 0) throw new RangeError("Expected a nonnegative stroke width")
    this.strokeWidth = width
    return this
  }
  setStrokeCap(cap: StrokeCap) {
    this.strokeCap = cap
    return this
  }
  setStrokeJoin(join: StrokeJoin) {
    this.strokeJoin = join
    return this
  }
  setStrokeMiter(limit: number) {
    finite(limit)
    if (limit < 0) throw new RangeError("Expected a nonnegative miter limit")
    this.strokeMiter = limit
    return this
  }
  setDash(intervals: readonly number[] | null, phase = 0) {
    finite(phase)
    if (!intervals?.length) {
      this.dash = null
      return this
    }
    if (intervals.length % 2 || intervals.some((n) => !Number.isFinite(n) || n <= 0))
      throw new RangeError("Expected an even number of positive dash intervals")
    this.dash = { intervals: [...intervals], phase }
    return this
  }
  setShader(shader: Shader | null) {
    this.shader = shader
    return this
  }
  setColorFilter(filter: ColorFilter | null) {
    this.colorFilter = filter
    return this
  }
}
