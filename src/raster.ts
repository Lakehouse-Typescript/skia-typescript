import { clamp, distance, mix, mod, same, type Matrix, type Point } from "./geometry.js"
import type { Dash, Paint } from "./paint.js"
import type { Contour, FillType, Path } from "./path.js"

function dashContour(contour: Contour, dash: Dash): Contour[] {
  const { intervals, phase = 0 } = dash,
    total = intervals.reduce((a, b) => a + b, 0)
  if (!Number.isFinite(total) || intervals.some((v) => v <= 0) || !total || intervals.length % 2)
    throw new RangeError("Invalid dash intervals")
  let offset = mod(phase, total),
    index = 0
  while (offset >= intervals[index]) offset -= intervals[index++]
  let left = intervals[index] - offset
  const parts: Contour[] = [],
    points = contour.points
  let run: Contour | undefined
  let splits = 0
  for (let i = 1; i < points.length + Number(contour.closed); i++) {
    const a = points[i - 1],
      b = points[i % points.length],
      len = distance(a, b)
    let done = 0
    while (done < len) {
      if (++splits > 1_000_000) throw new RangeError("Too many dash segments")
      const n = Math.min(left, len - done)
      if (index % 2 === 0) {
        if (!run) {
          run = { closed: false, points: [done ? mix(a, b, done / len) : a] }
          parts.push(run)
        }
        run.points.push(done + n >= len ? b : mix(a, b, (done + n) / len))
      }
      done += n
      left -= n
      if (left <= 0) {
        run = undefined
        index = (index + 1) % intervals.length
        left = intervals[index]
      }
    }
  }
  if (
    contour.closed &&
    parts.length &&
    same(parts[0].points[0], points[0]) &&
    same(parts.at(-1)!.points.at(-1)!, points[0])
  ) {
    if (parts.length === 1) parts[0].closed = true
    else parts[0].points = parts.pop()!.points.slice(0, -1).concat(parts[0].points)
  }
  return parts
}

function shift(p: Point, v: Point, k = 1): Point {
  return [p[0] + k * v[0], p[1] + k * v[1]]
}

// Give every stroke polygon the same winding so overlaps are painted exactly once.
function outline(contours: Contour[], paint: Paint, r: number, tolerance: number): Point[][] {
  const polygons: Point[][] = []
  function add(points: Point[]) {
    let area = 0,
      p = points[points.length - 1]
    for (const q of points) {
      area += p[0] * q[1] - p[1] * q[0]
      p = q
    }
    if (area !== 0) polygons.push(area < 0 ? points.reverse() : points)
  }
  let unit: Point[] | undefined
  function disk(p: Point) {
    if (!unit) {
      const n = clamp(4 * Math.ceil(Math.PI / (4 * Math.acos(1 - Math.min(1, tolerance / r)))), 12, 1024)
      unit = Array.from({ length: n }, (_, i) => [
        r * Math.cos((i * 2 * Math.PI) / n),
        r * Math.sin((i * 2 * Math.PI) / n),
      ])
    }
    add(unit.map((v) => shift(p, v)))
  }
  for (const { points: raw, closed } of contours) {
    const points = raw.filter((p, i) => i === 0 || !same(p, raw[i - 1]))
    if (closed && points.length > 1 && same(points[0], points.at(-1)!)) points.pop()
    const n = points.length
    if (n < 2) {
      if (raw.length > 1 && n === 1) {
        const [x, y] = points[0]
        if (paint.strokeCap === "round") disk(points[0])
        if (paint.strokeCap === "square")
          add([
            [x - r, y - r],
            [x + r, y - r],
            [x + r, y + r],
            [x - r, y + r],
          ])
      }
      continue
    }
    const normals: Point[] = []
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      let a = points[i],
        b = points[(i + 1) % n]
      const s = r / distance(a, b),
        t: Point = [(b[0] - a[0]) * s, (b[1] - a[1]) * s],
        v: Point = [-t[1], t[0]]
      normals.push(v)
      if (!closed && paint.strokeCap === "square") {
        if (i === 0) a = shift(a, t, -1)
        if (i === n - 2) b = shift(b, t)
      }
      add([shift(a, v), shift(a, v, -1), shift(b, v, -1), shift(b, v)])
    }
    if (!closed && paint.strokeCap === "round") {
      disk(points[0])
      disk(points[n - 1])
    }
    for (let i = closed ? 0 : 1; i < normals.length; i++) {
      const p = points[i],
        a = normals[(i + n - 1) % n],
        b = normals[i]
      if (paint.strokeJoin === "round") {
        disk(p)
        continue
      }
      const side = -Math.sign(a[0] * b[1] - a[1] * b[0])
      if (!side) continue
      const v: Point = [a[0] + b[0], a[1] + b[1]],
        len = Math.hypot(...v)
      const join = [p, shift(p, a, side)]
      if (paint.strokeJoin === "miter" && len > 0 && 2 * r <= paint.strokeMiter * len)
        join.push(shift(p, v, (side * 2 * r * r) / (len * len)))
      join.push(shift(p, b, side))
      add(join)
    }
  }
  return polygons
}

interface Edge {
  x: number
  y: number
  end: number
  slope: number
  delta: number
  stroke: boolean
  at: number
}
type Row = (y: number, left: number, right: number, coverage: Float32Array) => void

export function rasterize(path: Path, matrix: Matrix, paint: Paint, width: number, height: number, row: Row) {
  const tol = 0.04 / Math.max(matrix.maxScale(), 1e-9)
  const contours = path.flatten(tol),
    edges: Edge[] = []
  const fillType: FillType = paint.style === "stroke" ? "winding" : path.fillType
  const inverse = fillType === "inverseWinding" || fillType === "inverseEvenOdd"
  const evenOdd = fillType === "evenOdd" || fillType === "inverseEvenOdd"
  let bottom = 0
  function polygon(points: Point[], stroke: boolean) {
    if (points.length < 3) return
    let a = points[points.length - 1]
    for (const b of points) {
      const delta = a[1] < b[1] ? 1 : -1
      const [p, q] = delta === 1 ? [a, b] : [b, a]
      if (p[1] < q[1] && p[1] < height && q[1] > 0) {
        edges.push({
          x: p[0],
          y: p[1],
          end: q[1],
          slope: (q[0] - p[0]) / (q[1] - p[1]),
          delta,
          stroke,
          at: 0,
        })
        bottom = Math.max(bottom, q[1])
      }
      a = b
    }
  }
  const transform = (p: Point) => matrix.mapPoint(p)
  if (paint.style !== "stroke") for (const c of contours) polygon(c.points.map(transform), false)
  if (paint.style !== "fill") {
    const dashed = paint.dash ? contours.flatMap((c) => dashContour(c, paint.dash!)) : contours
    const hairline = paint.strokeWidth === 0
    const local = hairline
      ? dashed.map((c) => ({ closed: c.closed, points: c.points.map(transform) }))
      : dashed
    for (const poly of outline(local, paint, hairline ? 0.5 : paint.strokeWidth / 2, hairline ? 0.04 : tol))
      polygon(hairline ? poly : poly.map(transform), true)
  }
  if (!inverse && !edges.length) return
  edges.sort((a, b) => a.y - b.y)
  const first = inverse ? 0 : Math.max(0, Math.floor(edges[0].y))
  const last = inverse ? height : Math.min(height, Math.ceil(bottom))
  const samples = paint.antiAlias ? 8 : 1,
    weight = 1 / samples
  const coverage = new Float32Array(width),
    active: Edge[] = []
  let left = width,
    right = 0,
    next = 0
  // Integrate exact horizontal span lengths at uniformly spaced subpixel heights.
  function span(x0: number, x1: number) {
    if (!paint.antiAlias) {
      x0 = Math.round(x0)
      x1 = Math.round(x1)
    }
    x0 = Math.max(0, x0)
    x1 = Math.min(width, x1)
    if (!(x0 < x1)) return
    const lo = Math.floor(x0),
      hi = Math.ceil(x1)
    left = Math.min(left, lo)
    right = Math.max(right, hi)
    if (lo === hi - 1) {
      coverage[lo] += (x1 - x0) * weight
      return
    }
    coverage[lo] += (lo + 1 - x0) * weight
    for (let x = lo + 1; x < hi - 1; x++) coverage[x] += weight
    coverage[hi - 1] += (x1 - hi + 1) * weight
  }
  for (let y = first; y < last; y++) {
    coverage.fill(0, left, right)
    left = width
    right = 0
    for (let s = 0; s < samples; s++) {
      const line = y + (s + 0.5) / samples
      // At half-pixel ties Skia rounds binary bounds toward positive infinity.
      while (next < edges.length && (paint.antiAlias ? edges[next].y <= line : edges[next].y < line))
        active.push(edges[next++])
      let count = 0
      for (const e of active)
        if (paint.antiAlias ? line < e.end : line <= e.end) {
          e.at = e.x + (line - e.y) * e.slope
          active[count++] = e
        }
      active.length = count
      active.sort((a, b) => a.at - b.at)
      let fill = 0,
        stroke = 0,
        start = 0,
        inside = inverse
      for (const e of active) {
        if (e.stroke) stroke += e.delta
        else fill += e.delta
        const now = stroke !== 0 || (evenOdd ? (fill & 1) !== 0 : fill !== 0) !== inverse
        if (now !== inside) {
          if (inside) span(start, e.at)
          else start = e.at
          inside = now
        }
      }
      if (inside) span(start, width)
    }
    if (left < right) row(y, left, right, coverage)
  }
}
