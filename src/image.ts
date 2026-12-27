import { convertIndexedToRgb, encode, hasPngSignature } from "fast-png"
import { decodeSamples } from "./packed-png.js"
import { rgba, unpack, type RGBA } from "./color.js"
import { clamp, finite, mod, rect, type Rect } from "./geometry.js"
import { Shader, type TileMode } from "./paint.js"

export type Sampling = "nearest" | "linear"
export type Bytes = Uint8Array | Uint8ClampedArray
export interface ImageDataLike {
  readonly width: number
  readonly height: number
  readonly data: Bytes
}

export function size(width: number, height: number) {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 64 * 1024 * 1024
  )
    throw new RangeError("Expected positive integer dimensions up to 64 megapixels")
  return width * height * 4
}

export function readColor(data: Bytes, i: number): number {
  return ((data[i + 3] << 24) | (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]) >>> 0
}

export function pixel(data: Bytes, w: number, h: number, x: number, y: number): RGBA {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= w || y < 0 || y >= h)
    throw new RangeError("Pixel outside image")
  return unpack(readColor(data, 4 * (y * w + x)))
}

function decodePixels(input: Uint8Array) {
  if (input.byteLength < 33 || !hasPngSignature(input)) throw new TypeError("Expected PNG bytes")
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength)
  size(view.getUint32(16), view.getUint32(20))
  const png = decodeSamples(input, view)
  const { width, height, transparency: key } = png
  const indexed = png.palette && png.channels === 1
  const data = indexed ? convertIndexedToRgb(png) : png.data
  const depth = indexed ? 8 : png.depth,
    channels = indexed ? png.palette![0].length : png.channels
  if (depth === 8 && channels === 4 && data instanceof Uint8Array) {
    // The decoder owns these unfiltered bytes, already in straight RGBA order.
    const out = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
    return { width, height, out }
  }
  const out = new Uint8ClampedArray(size(width, height))
  const mask = (1 << depth) - 1,
    stride = Math.ceil((width * depth) / 8)
  for (let i = 0; i < width * height; i++) {
    const j = channels * i
    const bit = (i % width) * depth
    const r =
      depth < 8
        ? (data[Math.floor(i / width) * stride + (bit >> 3)] >>> (8 - depth - (bit % 8))) & mask
        : data[j]
    const g = channels < 3 ? r : data[j + 1],
      b = channels < 3 ? r : data[j + 2]
    const transparent =
      key?.length === 1 ? r === key[0] : key?.length === 3 && r === key[0] && g === key[1] && b === key[2]
    const a = transparent ? 0 : channels % 2 === 0 ? data[j + channels - 1] : mask
    out[4 * i] = (r * 255) / mask
    out[4 * i + 1] = (g * 255) / mask
    out[4 * i + 2] = (b * 255) / mask
    out[4 * i + 3] = (a * 255) / mask
  }
  return { width, height, out }
}

function tileIndex(i: number, lo: number, hi: number, mode: TileMode) {
  if (i >= lo && i < hi) return i
  const n = hi - lo
  switch (mode) {
    case "decal":
      return -1
    case "clamp":
      return clamp(i, lo, hi - 1)
    case "repeat":
      return lo + mod(i - lo, n)
    case "mirror": {
      const j = mod(i - lo, 2 * n)
      return lo + (j < n ? j : 2 * n - 1 - j)
    }
  }
}

export class Image {
  readonly #pixels: Uint8ClampedArray
  private constructor(
    readonly width: number,
    readonly height: number,
    data: Uint8ClampedArray,
  ) {
    this.#pixels = data
    Object.freeze(this)
  }
  static fromRGBA(width: number, height: number, bytes: Bytes) {
    if (size(width, height) !== bytes.length) throw new RangeError("Expected four RGBA bytes per pixel")
    return new Image(width, height, new Uint8ClampedArray(bytes))
  }
  /** Copy a top-down, straight-alpha RGBA8 image. */
  static fromImageData({ width, height, data }: ImageDataLike) {
    return Image.fromRGBA(width, height, data)
  }
  static fromEncoded(bytes: Uint8Array | ArrayBuffer) {
    const { width, height, out } = decodePixels(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    return new Image(width, height, out)
  }
  readPixels() {
    return this.#pixels.slice()
  }
  toImageData() {
    return { width: this.width, height: this.height, data: this.readPixels() }
  }
  getPixel(x: number, y: number) {
    return pixel(this.#pixels, this.width, this.height, x, y)
  }
  encodeToBytes() {
    return encode({ width: this.width, height: this.height, data: this.#pixels, channels: 4, depth: 8 })
  }
  makeShader(
    tileX: TileMode = "clamp",
    tileY: TileMode = tileX,
    sampling: Sampling = "nearest",
    subset: Rect = rect(0, 0, this.width, this.height),
  ) {
    const { width, height } = this,
      data = this.#pixels
    const l = Math.floor(subset.left),
      r = Math.ceil(subset.right),
      t = Math.floor(subset.top),
      b = Math.ceil(subset.bottom)
    finite(l, r, t, b)
    if (l < 0 || t < 0 || r > width || b > height || l >= r || t >= b)
      throw new RangeError("Invalid image subset")
    function at(x: number, y: number) {
      x = tileIndex(x, l, r, tileX)
      y = tileIndex(y, t, b, tileY)
      return x < 0 || y < 0 ? -1 : 4 * (y * width + x)
    }
    if (sampling === "nearest")
      return new Shader((x, y) => {
        const i = at(Math.floor(x), Math.floor(y))
        return i < 0 ? 0 : readColor(data, i)
      })
    return new Shader((x, y) => {
      const u = Math.floor(x - 0.5),
        v = Math.floor(y - 0.5)
      const dx = x - u - 0.5,
        dy = y - v - 0.5
      let a = 0,
        red = 0,
        green = 0,
        blue = 0
      for (let j = 0; j < 4; j++) {
        const i = at(u + (j & 1), v + (j >> 1))
        if (i < 0) continue
        const w = (j & 1 ? dx : 1 - dx) * (j & 2 ? dy : 1 - dy) * data[i + 3]
        a += w
        red += w * data[i]
        green += w * data[i + 1]
        blue += w * data[i + 2]
      }
      return a ? rgba(red / a, green / a, blue / a, a) : 0
    })
  }

  /** Separable Gaussian convolution, with transparent pixels outside the image. */
  blur(sigmaX: number, sigmaY = sigmaX): Image {
    finite(sigmaX, sigmaY)
    if (sigmaX < 0 || sigmaY < 0) throw new RangeError("Expected a nonnegative sigma")
    const { width: w, height: h } = this
    function pass(input: Uint8ClampedArray, sigma: number, vertical: boolean) {
      if (!sigma) return input
      const extent = Math.ceil(3 * sigma)
      const radius = Math.min(extent, (vertical ? h : w) - 1)
      const weightAt = (i: number) => Math.exp(-0.5 * (i / sigma) ** 2)
      const kernel = Float64Array.from({ length: radius + 1 }, (_, i) => weightAt(i))
      // Transparent samples outside the image still contribute to the normalizer.
      let sum = kernel.reduce((s, n) => s + 2 * n, 0) - 1
      if (extent > 65536)
        sum = 2.499860889 * sigma // Gaussian integral over ±3σ
      else for (let i = radius + 1; i <= extent; i++) sum += 2 * weightAt(i)
      const out = new Uint8ClampedArray(input.length)
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = 4 * (y * w + x),
            pos = vertical ? y : x,
            limit = vertical ? h : w
          let red = 0,
            green = 0,
            blue = 0,
            alpha = 0
          for (let d = -Math.min(pos, radius); d <= Math.min(limit - pos - 1, radius); d++) {
            const j = i + d * (vertical ? w : 1) * 4
            const weight = kernel[Math.abs(d)] * input[j + 3]
            alpha += weight
            red += input[j] * weight
            green += input[j + 1] * weight
            blue += input[j + 2] * weight
          }
          if (alpha > 0) {
            out[i] = red / alpha
            out[i + 1] = green / alpha
            out[i + 2] = blue / alpha
            out[i + 3] = alpha / sum
          }
        }
      return out
    }
    return new Image(w, h, pass(pass(this.#pixels, sigmaX, false), sigmaY, true))
  }
}
