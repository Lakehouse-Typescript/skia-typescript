import { composite, parseColor, withAlpha, type BlendMode, type Color } from "./color.js"
import { finite, Matrix } from "./geometry.js"
import { DrawingContext, type ClipOp, type PaintInput } from "./drawing.js"
import { Image, pixel, readColor, size, type Bytes } from "./image.js"
import { Paint } from "./paint.js"
import { Path } from "./path.js"
import { rasterize } from "./raster.js"

interface State {
  matrix: Matrix
  clip: Uint8ClampedArray | null
  target: Uint8ClampedArray
}
interface Saved {
  state: State
  layer?: Paint
}

const asPaint = (p: PaintInput) => (p instanceof Paint ? p : new Paint(p))

export class Canvas extends DrawingContext {
  #state: State
  #stack: Saved[] = []
  constructor(
    readonly width: number,
    readonly height: number,
    pixels?: Uint8ClampedArray,
  ) {
    super()
    const count = size(width, height)
    if (pixels && pixels.length !== count) throw new RangeError("Expected matching pixel buffer dimensions")
    this.#state = { matrix: Matrix.identity, clip: null, target: pixels ?? new Uint8ClampedArray(count) }
  }
  save() {
    const count = this.getSaveCount()
    this.#stack.push({ state: this.#state })
    this.#state = { ...this.#state }
    return count
  }
  saveLayer(paint: PaintInput = {}) {
    const count = this.getSaveCount()
    const target = new Uint8ClampedArray(this.#state.target.length)
    this.#stack.push({ state: this.#state, layer: new Paint(paint) })
    // Apply the parent clip on restore so fractional edges receive coverage once.
    this.#state = { matrix: this.#state.matrix, clip: null, target }
    return count
  }
  getSaveCount() {
    return this.#stack.length + 1
  }
  restore() {
    const saved = this.#stack.pop()
    if (!saved) return this
    const data = this.#state.target
    this.#state = saved.state
    if (saved.layer) {
      const { target, clip } = this.#state,
        paint = saved.layer,
        alpha = paint.getAlphaf()
      for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3] && !paint.colorFilter && paint.blendMode === "srcOver") continue
        let color = withAlpha(readColor(data, i), data[i + 3] * alpha)
        if (paint.colorFilter) color = paint.colorFilter.filter(color)
        composite(target, i, color, paint.blendMode, clip ? clip[i / 4] / 255 : 1)
      }
    }
    return this
  }
  getTotalMatrix() {
    return this.#state.matrix
  }
  setMatrix(matrix: Matrix) {
    this.#state.matrix = matrix
    return this
  }
  clipPath(path: Path, op: ClipOp = "intersect", antiAlias = false) {
    const { clip, matrix } = this.#state
    const mask = new Uint8ClampedArray(this.width * this.height)
    if (op === "difference") {
      if (clip) mask.set(clip)
      else mask.fill(255)
    }
    rasterize(path, matrix, new Paint({ antiAlias }), this.width, this.height, (y, l, r, row) => {
      for (let x = l; x < r; x++) {
        const index = y * this.width + x
        mask[index] = (clip?.[index] ?? 255) * (op === "difference" ? 1 - row[x] : row[x])
      }
    })
    this.#state.clip = mask
    return this
  }
  drawColor(color: Color, mode: BlendMode = "srcOver") {
    const c = parseColor(color),
      { target, clip } = this.#state
    if (
      !clip &&
      target.byteOffset % 4 === 0 &&
      (mode === "src" || (mode === "srcOver" && c >>> 24 === 255))
    ) {
      // Write the first pixel in RGBA order, then repeat its native byte representation.
      composite(target, 0, c, mode, 1)
      const pixels = new Uint32Array(target.buffer, target.byteOffset, target.length / 4)
      pixels.fill(pixels[0], 1)
      return this
    }
    for (let i = 0; i < target.length; i += 4) composite(target, i, c, mode, clip ? clip[i / 4] / 255 : 1)
    return this
  }
  private draw(path: Path | null, paint: Paint) {
    const { matrix, clip, target } = this.#state
    const m = matrix.invert()
    if (!m && path) return this
    const { color, shader, colorFilter, blendMode } = paint,
      alpha = paint.getAlphaf(),
      width = this.width
    const shade = (y: number, l: number, r: number, row?: Float32Array) => {
      for (let x = l; x < r; x++) {
        const index = width * y + x
        const coverage = (clip ? clip[index] / 255 : 1) * (row ? Math.min(1, row[x]) : 1)
        if (coverage <= 0) continue
        let c = color
        if (shader) {
          if (!m) continue
          c = shader.sample(
            m.a * (x + 0.5) + m.c * (y + 0.5) + m.tx,
            m.b * (x + 0.5) + m.d * (y + 0.5) + m.ty,
          )
          if (alpha !== 1) c = withAlpha(c, (c >>> 24) * alpha)
        }
        if (colorFilter) c = colorFilter.filter(c)
        composite(target, index * 4, c, blendMode, coverage)
      }
    }
    if (path) rasterize(path, matrix, paint, width, this.height, shade)
    else for (let y = 0; y < this.height; y++) shade(y, 0, width)
    return this
  }
  drawPaint(paint: PaintInput) {
    return this.draw(null, asPaint(paint))
  }
  drawPath(path: Path, paint: PaintInput) {
    return this.draw(path, asPaint(paint))
  }
  readPixels() {
    return this.#state.target.slice()
  }
  getPixel(x: number, y: number) {
    return pixel(this.#state.target, this.width, this.height, x, y)
  }
  writePixels(bytes: Bytes, width: number, height: number, x = 0, y = 0) {
    finite(x, y)
    if (!Number.isInteger(x) || !Number.isInteger(y) || bytes.length !== size(width, height))
      throw new RangeError("Invalid pixel layout")
    const start = Math.max(0, -x),
      end = Math.min(width, this.width - x)
    if (start >= end) return false
    const top = Math.max(0, -y),
      bottom = Math.min(height, this.height - y)
    if (top >= bottom) return false
    const target = this.#state.target
    if (x === 0 && width === this.width) {
      target.set(bytes.subarray(4 * top * width, 4 * bottom * width), 4 * (top + y) * width)
      return true
    }
    // A row written now may otherwise overwrite a later source row in the same backing store.
    if (bytes.buffer === target.buffer) bytes = new Uint8ClampedArray(bytes)
    for (let j = top; j < bottom; j++) {
      target.set(
        bytes.subarray(4 * (j * width + start), 4 * (j * width + end)),
        4 * ((j + y) * this.width + x + start),
      )
    }
    return true
  }
}

export class Surface {
  readonly #pixels: Uint8ClampedArray
  readonly #canvas: Canvas
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.#pixels = new Uint8ClampedArray(size(width, height))
    this.#canvas = new Canvas(width, height, this.#pixels)
  }
  static makeRaster(width: number, height: number) {
    return new Surface(width, height)
  }
  getCanvas() {
    return this.#canvas
  }
  makeImageSnapshot() {
    return Image.fromRGBA(this.width, this.height, this.#pixels)
  }
  readPixels() {
    return this.#pixels.slice()
  }
  getPixel(x: number, y: number) {
    return pixel(this.#pixels, this.width, this.height, x, y)
  }
  encodeToBytes() {
    return this.makeImageSnapshot().encodeToBytes()
  }
}
export function makeSurface(width: number, height: number) {
  return new Surface(width, height)
}
