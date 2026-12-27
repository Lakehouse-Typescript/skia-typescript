import * as opentype from "opentype.js"
import { finite } from "./geometry.js"
import { Path } from "./path.js"

// Bundlers expose ESM named exports, while Node loads the CommonJS namespace.
const parse = opentype.parse ?? opentype.default.parse

export class Typeface {
  #face: opentype.Font
  constructor(bytes: Uint8Array | ArrayBuffer) {
    this.#face = parse(bytes instanceof Uint8Array ? Uint8Array.from(bytes).buffer : bytes.slice(0))
  }
  static fromData(bytes: Uint8Array | ArrayBuffer) {
    return new Typeface(bytes)
  }
  getGlyphID(char: string) {
    return this.#face.charToGlyphIndex(char)
  }
  getMetrics(size: number) {
    const scale = size / this.#face.unitsPerEm
    return { ascent: -this.#face.ascender * scale, descent: -this.#face.descender * scale }
  }
  measureText(text: string, size: number) {
    return this.#face.getAdvanceWidth(text, size)
  }
  getPath(text: string, x: number, y: number, size: number) {
    const path = new Path()
    for (const c of this.#face.getPath(text, x, y, size).commands) {
      switch (c.type) {
        case "M":
          path.moveTo(c.x, c.y)
          break
        case "L":
          path.lineTo(c.x, c.y)
          break
        case "Q":
          path.quadTo(c.x1, c.y1, c.x, c.y)
          break
        case "C":
          path.cubicTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y)
          break
        case "Z":
          path.close()
          break
      }
    }
    return path
  }
}

export class Font {
  constructor(
    readonly typeface: Typeface,
    readonly size = 12,
  ) {
    finite(size)
    if (size <= 0) throw new RangeError("Expected a positive font size")
  }
  withSize(size: number) {
    return new Font(this.typeface, size)
  }
  getMetrics() {
    return this.typeface.getMetrics(this.size)
  }
  measureText(text: string) {
    return this.typeface.measureText(text, this.size)
  }
  getPath(text: string, x = 0, y = 0) {
    return this.typeface.getPath(text, x, y, this.size)
  }
}
