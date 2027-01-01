import svgpath from "svgpath"
import {
  Matrix,
  bounds,
  clamp,
  distance,
  empty,
  finite,
  mix,
  rect,
  same,
  type Point,
  type Rect,
} from "./geometry.js"

export type FillType = "winding" | "evenOdd" | "inverseWinding" | "inverseEvenOdd"
export type Direction = "cw" | "ccw"
export interface PathSample {
  position: Point
  tangent: Point
}

export interface Contour {
  points: Point[]
  closed: boolean
}
type Verb = { op: "M" | "L" | "Q" | "K" | "C" | "Z"; points: Point[]; weight: number }
const origin: Point = [0, 0]
const middle = (p: Point, q: Point) => mix(p, q, 0.5)

function distanceToSegment(p: Point, a: Point, b: Point) {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    len = x * x + y * y
  if (!len) return distance(p, a)
  const t = clamp(((p[0] - a[0]) * x + (p[1] - a[1]) * y) / len)
  return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y)
}

// Splitting a rational quadratic at t=1/2 gives two conics with equal weights.
function flattenQuad(out: Point[], a: Point, b: Point, c: Point, w: number, tol: number, depth = 0) {
  if (depth === 16 || distanceToSegment(b, a, c) <= tol) {
    out.push(c)
    return
  }
  const p = mix(a, b, w / (1 + w)),
    q = mix(c, b, w / (1 + w)),
    m = middle(p, q)
  const next = Math.sqrt((1 + w) / 2)
  flattenQuad(out, a, p, m, next, tol, depth + 1)
  flattenQuad(out, m, q, c, next, tol, depth + 1)
}
function flattenCubic(out: Point[], a: Point, b: Point, c: Point, d: Point, tol: number, depth = 0) {
  if (depth === 16 || Math.max(distanceToSegment(b, a, d), distanceToSegment(c, a, d)) <= tol) {
    out.push(d)
    return
  }
  const ab = middle(a, b),
    bc = middle(b, c),
    cd = middle(c, d)
  const p = middle(ab, bc),
    q = middle(bc, cd),
    m = middle(p, q)
  flattenCubic(out, a, ab, p, m, tol, depth + 1)
  flattenCubic(out, m, q, cd, d, tol, depth + 1)
}

function roots(a: number, b: number, c: number) {
  if (Math.abs(a) < 1e-14) return b === 0 ? [] : [-c / b]
  const delta = b * b - 4 * a * c
  if (delta < 0) return []
  const d = Math.sqrt(delta)
  return [(-b + d) / (2 * a), (-b - d) / (2 * a)]
}
function extrema(a: Point, { points, weight: w, op }: Verb) {
  const out: Point[] = []
  for (const k of [0, 1]) {
    const x = a[k],
      b = points[0][k],
      c = points[1][k]
    if (op === "C") {
      const d = points[2][k]
      for (const t of roots(-x + 3 * b - 3 * c + d, 2 * (x - 2 * b + c), b - x)) {
        if (t <= 0 || t >= 1) continue
        const ab = mix(a, points[0], t),
          bc = mix(points[0], points[1], t),
          cd = mix(points[1], points[2], t)
        out.push(mix(mix(ab, bc, t), mix(bc, cd, t), t))
      }
    } else {
      for (const t of roots((w - 1) * (c - x), x - 2 * w * b + c + 2 * (w - 1) * x, w * (b - x))) {
        if (t <= 0 || t >= 1) continue
        const u = 1 - t,
          den = u * u + 2 * w * u * t + t * t
        const at = (i: number) => (u * u * a[i] + 2 * w * u * t * points[0][i] + t * t * points[1][i]) / den
        out.push([at(0), at(1)])
      }
    }
  }
  return out
}

export class Path {
  #verbs: Verb[] = []
  #start: Point = origin
  #current: Point = origin
  fillType: FillType = "winding"

  static fromSVGString(data: string) {
    const parsed = svgpath(data)
    if (parsed.err) throw new SyntaxError(parsed.err)
    const path = new Path()
    parsed
      .abs()
      .unshort()
      .unarc()
      .iterate((s, _i, x, y) => {
        switch (s[0]) {
          case "M":
            path.moveTo(s[1], s[2])
            break
          case "L":
            path.lineTo(s[1], s[2])
            break
          case "H":
            path.lineTo(s[1], y)
            break
          case "V":
            path.lineTo(x, s[1])
            break
          case "Q":
            path.quadTo(s[1], s[2], s[3], s[4])
            break
          case "C":
            path.cubicTo(s[1], s[2], s[3], s[4], s[5], s[6])
            break
          case "Z":
          case "z":
            path.close()
            break
          default:
            throw new SyntaxError(`Unexpected path verb ${s[0]}`)
        }
      })
    return path
  }

  private append(op: Verb["op"], points: Point[], weight = 1): this {
    for (const p of points) finite(...p)
    if (op === "M") this.#start = points[0]
    else if (op !== "Z" && (this.isEmpty() || this.#verbs.at(-1)?.op === "Z")) this.moveTo(...this.#current)
    this.#current = op === "Z" ? this.#start : points[points.length - 1]
    this.#verbs.push({ op, points, weight })
    return this
  }
  isEmpty() {
    return this.#verbs.length === 0
  }
  countVerbs() {
    return this.#verbs.length
  }
  getLastPoint(): Point | null {
    return this.isEmpty() ? null : [...this.#current]
  }
  setFillType(value: FillType) {
    this.fillType = value
    return this
  }
  getFillType() {
    return this.fillType
  }
  reset() {
    this.#verbs = []
    this.#current = this.#start = origin
    this.fillType = "winding"
    return this
  }
  copy(): Path {
    return new Path().addPath(this).setFillType(this.fillType)
  }
  moveTo(x: number, y: number) {
    return this.append("M", [[x, y]])
  }
  lineTo(x: number, y: number) {
    return this.append("L", [[x, y]])
  }
  quadTo(x1: number, y1: number, x2: number, y2: number) {
    return this.append("Q", [
      [x1, y1],
      [x2, y2],
    ])
  }
  conicTo(x1: number, y1: number, x2: number, y2: number, weight: number) {
    finite(weight)
    if (weight <= 0) return this.lineTo(x2, y2)
    return this.append(
      weight === 1 ? "Q" : "K",
      [
        [x1, y1],
        [x2, y2],
      ],
      weight,
    )
  }
  cubicTo(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) {
    return this.append("C", [
      [x1, y1],
      [x2, y2],
      [x3, y3],
    ])
  }
  close() {
    if (this.isEmpty() || this.#verbs.at(-1)?.op === "Z") return this
    return this.append("Z", [])
  }
  addPoly(points: readonly Point[], close = false) {
    if (points.length) {
      this.moveTo(...points[0])
      for (let i = 1; i < points.length; i++) this.lineTo(...points[i])
      if (close) this.close()
    }
    return this
  }
  addRect(r: Rect, direction: Direction = "cw") {
    const { left: l, top: t, right: x, bottom: y } = r
    return this.addPoly(
      direction === "cw"
        ? [
            [l, t],
            [x, t],
            [x, y],
            [l, y],
          ]
        : [
            [l, t],
            [l, y],
            [x, y],
            [x, t],
          ],
      true,
    )
  }
  addRoundRect(r: Rect, rx: number, ry = rx, direction: Direction = "cw") {
    if (empty(r)) return this
    finite(rx, ry)
    if (rx <= 0 || ry <= 0) return this.addRect(r, direction)
    const { left: l, top: t, right: x, bottom: y } = r
    const s = Math.min(1, (x - l) / (2 * rx), (y - t) / (2 * ry)),
      w = Math.SQRT1_2
    rx *= s
    ry *= s
    this.moveTo(l + rx, t)
    if (direction === "ccw") {
      return this.conicTo(l, t, l, t + ry, w)
        .lineTo(l, y - ry)
        .conicTo(l, y, l + rx, y, w)
        .lineTo(x - rx, y)
        .conicTo(x, y, x, y - ry, w)
        .lineTo(x, t + ry)
        .conicTo(x, t, x - rx, t, w)
        .close()
    }
    return this.lineTo(x - rx, t)
      .conicTo(x, t, x, t + ry, w)
      .lineTo(x, y - ry)
      .conicTo(x, y, x - rx, y, w)
      .lineTo(l + rx, y)
      .conicTo(l, y, l, y - ry, w)
      .lineTo(l, t + ry)
      .conicTo(l, t, l + rx, t, w)
      .close()
  }
  addCircle(cx: number, cy: number, radius: number, direction: Direction = "cw") {
    if (radius <= 0) return this
    return this.addOval(rect(cx - radius, cy - radius, 2 * radius, 2 * radius), direction)
  }
  addOval(r: Rect, direction: Direction = "cw") {
    if (empty(r)) return this
    return this.arcTo(r, 0, direction === "cw" ? 360 : -360, true).close()
  }
  addArc(r: Rect, start: number, sweep: number) {
    return this.arcTo(r, start, sweep, true)
  }
  arcTo(r: Rect, start: number, sweep: number, forceMoveTo = false) {
    finite(start, sweep)
    if (empty(r)) return this
    const rx = (r.right - r.left) / 2,
      ry = (r.bottom - r.top) / 2
    const rad = Math.PI / 180,
      steps = Math.ceil(Math.abs(clamp(sweep, -360, 360)) / 90)
    const step = steps ? (clamp(sweep, -360, 360) * rad) / steps : 0,
      w = Math.cos(step / 2)
    const clean = (v: number) => (Math.abs(v) < 1e-14 ? 0 : v)
    const p = (a: number, weight = 1): Point => [
      r.left + rx + (rx * clean(Math.cos(a))) / weight,
      r.top + ry + (ry * clean(Math.sin(a))) / weight,
    ]
    const a = (start % 360) * rad,
      first = p(a)
    if (forceMoveTo || this.isEmpty()) this.moveTo(...first)
    else if (!same(this.#current, first)) this.lineTo(...first)
    for (let i = 0; i < steps; i++) this.conicTo(...p(a + step * (i + 0.5), w), ...p(a + step * (i + 1)), w)
    return this
  }
  addPath(other: Path, matrix = Matrix.identity) {
    for (const v of other.#verbs.slice())
      this.append(
        v.op,
        v.points.map((p) => matrix.mapPoint(p)),
        v.weight,
      )
    return this
  }
  transform(matrix: Matrix) {
    const p = new Path().addPath(this, matrix)
    this.#verbs = p.#verbs
    this.#current = p.#current
    this.#start = p.#start
    return this
  }
  offset(dx: number, dy: number) {
    return this.transform(Matrix.translate(dx, dy))
  }
  getBounds() {
    return bounds(this.#verbs.flatMap((v) => v.points))
  }
  computeTightBounds() {
    const points: Point[] = []
    let start = origin,
      a = origin
    for (const v of this.#verbs) {
      if (v.op === "M") start = v.points[0]
      if (v.points.length > 1) points.push(...extrema(a, v))
      a = v.points.at(-1) ?? start
      points.push(a)
    }
    return bounds(points)
  }
  flatten(tolerance = 0.05): Contour[] {
    if (!(tolerance > 0 && Number.isFinite(tolerance))) throw new RangeError("Expected a positive tolerance")
    const contours: Contour[] = []
    let points: Point[] = []
    for (const { op, points: p, weight } of this.#verbs) {
      const a = points.at(-1) ?? origin
      switch (op) {
        case "M":
          points = [[...p[0]]]
          contours.push({ points, closed: false })
          break
        case "L":
          points.push([...p[0]])
          break
        case "Q":
        case "K":
          flattenQuad(points, a, p[0], [...p[1]], weight, tolerance)
          break
        case "C":
          flattenCubic(points, a, p[0], p[1], [...p[2]], tolerance)
          break
        case "Z":
          contours[contours.length - 1].closed = true
          break
      }
    }
    return contours
  }
  contains(x: number, y: number) {
    finite(x, y)
    let winding = 0
    for (const { points } of this.flatten(0.01)) {
      let p = points[points.length - 1]
      for (const q of points) {
        const cross = (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
        if (!cross && (x - p[0]) * (x - q[0]) <= 0 && (y - p[1]) * (y - q[1]) <= 0 && !same(p, q))
          return !this.fillType.startsWith("inverse")
        if (p[1] <= y && y < q[1] && cross > 0) winding++
        if (q[1] <= y && y < p[1] && cross < 0) winding--
        p = q
      }
    }
    const evenOdd = this.fillType === "evenOdd" || this.fillType === "inverseEvenOdd"
    return (evenOdd ? !!(winding & 1) : winding !== 0) !== this.fillType.startsWith("inverse")
  }
  toSVGString(tolerance = 0.05): string {
    if (!(tolerance > 0 && Number.isFinite(tolerance))) throw new RangeError("Expected a positive tolerance")
    let a = origin
    return this.#verbs
      .map(({ op, points: p, weight }) => {
        let result: string
        if (op === "K") {
          const line: Point[] = []
          flattenQuad(line, a, p[0], p[1], weight, tolerance)
          result = "L" + line.join(" ")
        } else result = op + p.join(" ")
        a = p.at(-1) ?? origin
        return result
      })
      .join(" ")
  }
}

export class PathMeasure {
  #contours: { points: Point[]; offsets: number[]; closed: boolean }[] = []
  #index = 0
  constructor(path: Path, forceClosed = false, tolerance = 0.01) {
    for (const contour of path.flatten(tolerance)) {
      const closed = forceClosed || contour.closed,
        points: Point[] = [],
        offsets: number[] = []
      if (closed) contour.points.push(contour.points[0])
      for (const p of contour.points) {
        const last = points.at(-1)
        if (last && same(p, last)) continue
        offsets.push(last ? offsets[offsets.length - 1] + distance(last, p) : 0)
        points.push(p)
      }
      if (points.length > 1) this.#contours.push({ points, offsets, closed })
    }
  }
  getLength(): number {
    return this.#contours[this.#index]?.offsets.at(-1) ?? 0
  }
  isClosed() {
    return this.#contours[this.#index]?.closed ?? false
  }
  nextContour() {
    if (this.#index + 1 >= this.#contours.length) return false
    this.#index++
    return true
  }
  getPosTan(distance: number): PathSample | null {
    finite(distance)
    const contour = this.#contours[this.#index]
    if (!contour) return null
    const { points, offsets } = contour,
      d = clamp(distance, 0, this.getLength())
    let lo = 1,
      hi = points.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (offsets[mid] < d) lo = mid + 1
      else hi = mid
    }
    const p = points[lo - 1],
      q = points[lo],
      len = offsets[lo] - offsets[lo - 1]
    return {
      position: mix(p, q, (d - offsets[lo - 1]) / len),
      tangent: [(q[0] - p[0]) / len, (q[1] - p[1]) / len],
    }
  }
  getSegment(start: number, end: number): Path | null {
    finite(start, end)
    start = Math.max(0, start)
    end = Math.min(this.getLength(), end)
    if (end <= start) return null
    const { points, offsets } = this.#contours[this.#index]
    const path = new Path().moveTo(...this.getPosTan(start)!.position)
    for (let i = 1; i < points.length && offsets[i] < end; i++)
      if (offsets[i] > start) path.lineTo(...points[i])
    return path.lineTo(...this.getPosTan(end)!.position)
  }
}
