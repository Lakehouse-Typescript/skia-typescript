export type Point = readonly [x: number, y: number]
export interface Rect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export function finite(...values: number[]): void {
  if (!values.every(Number.isFinite)) throw new RangeError("Expected finite coordinates")
}

export function ltrb(left: number, top: number, right: number, bottom: number): Rect {
  finite(left, top, right, bottom)
  return { left, top, right, bottom }
}

export function rect(x: number, y: number, width: number, height: number): Rect {
  return ltrb(x, y, x + width, y + height)
}

export function empty(r: Rect): boolean {
  return r.left >= r.right || r.top >= r.bottom
}

export function bounds(points: Iterable<Point>): Rect {
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const [x, y] of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return left === Infinity ? rect(0, 0, 0, 0) : ltrb(left, top, right, bottom)
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const mix = (a: Point, b: Point, t: number): Point => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]
export const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])
export const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1]
export const clamp = (n: number, low = 0, high = 1) => Math.max(low, Math.min(high, n))
export const mod = (x: number, y: number) => ((x % y) + y) % y

/** Affine column-vector transform. concat(B) applies B before this matrix. */
export class Matrix {
  constructor(
    readonly a = 1,
    readonly b = 0,
    readonly c = 0,
    readonly d = 1,
    readonly tx = 0,
    readonly ty = 0,
  ) {
    finite(a, b, c, d, tx, ty)
    Object.freeze(this)
  }
  static readonly identity = new Matrix()
  static translate(x: number, y: number) {
    return new Matrix(1, 0, 0, 1, x, y)
  }
  static scale(x: number, y = x) {
    return new Matrix(x, 0, 0, y)
  }
  static rotate(degrees: number, px = 0, py = 0) {
    const radians = (degrees * Math.PI) / 180
    const c = Math.cos(radians),
      s = Math.sin(radians)
    return new Matrix(c, s, -s, c, px - px * c + py * s, py - px * s - py * c)
  }
  static skew(x: number, y: number) {
    return new Matrix(1, y, x, 1)
  }
  concat(m: Matrix): Matrix {
    const { a, b, c, d, tx, ty } = this
    return new Matrix(
      a * m.a + c * m.b,
      b * m.a + d * m.b,
      a * m.c + c * m.d,
      b * m.c + d * m.d,
      a * m.tx + c * m.ty + tx,
      b * m.tx + d * m.ty + ty,
    )
  }
  invert(): Matrix | null {
    const { a, b, c, d, tx, ty } = this
    const det = a * d - b * c
    if (!det) return null
    return new Matrix(d / det, -b / det, -c / det, a / det, (c * ty - d * tx) / det, (b * tx - a * ty) / det)
  }
  mapPoint([x, y]: Point): Point {
    return [this.a * x + this.c * y + this.tx, this.b * x + this.d * y + this.ty]
  }
  mapRect({ left: l, top: t, right: r, bottom: b }: Rect): Rect {
    return bounds(
      (
        [
          [l, t],
          [r, t],
          [l, b],
          [r, b],
        ] as Point[]
      ).map((p) => this.mapPoint(p)),
    )
  }
  maxScale(): number {
    const { a, b, c, d } = this
    return (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2
  }
}
