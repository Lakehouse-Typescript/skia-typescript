import test from "node:test"
import { deepEqual, equal, throws, ok } from "node:assert/strict"
import { readFileSync } from "node:fs"
import { decode, encode } from "fast-png"
import { Canvas, Surface, Image, Font, Typeface, rect, unpack } from "skia-typescript"

const rgba = Uint8ClampedArray.of(255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 128, 255, 255, 255, 255)
const fontData = readFileSync(new URL("../examples/space-grotesk-latin-700-normal.woff", import.meta.url))
test("image data snapshots accept packed RGBA views and isolate edits", () => {
  const pixels = Uint8Array.of(99, ...rgba, 0)
  const image = Image.fromImageData({ width: 2, height: 2, data: pixels.subarray(1, -1) })
  pixels.fill(0)
  const copy = image.toImageData()
  deepEqual(copy, { width: 2, height: 2, data: rgba })
  copy.data.fill(0)
  deepEqual(image.readPixels(), rgba)
  throws(() => Image.fromImageData({ width: 1, height: 2, data: rgba }))
})

test("Adam7 palette rows preserve partial alpha, offsets and chunk checksums", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACAgMAAAGXHb4fAAAADFBMVEUAAAAAVamqAAAAAP9vmYGMAAAAAnRSTlMAVW2SaEMAAAAQSURBVAjXY2hgOMDgwKACAAgsAaVFgoB7AAAAAElFTkSuQmCC",
    "base64",
  )
  const input = Buffer.concat([Buffer.alloc(3), png, Buffer.alloc(2)]).subarray(3, -2)
  const pixels = Image.fromEncoded(input).readPixels()
  deepEqual(
    [...pixels],
    [170, 0, 0, 255, 0, 85, 169, 85, 0, 0, 255, 255, 0, 0, 0, 0, 170, 0, 0, 255, 0, 85, 169, 85],
  )
  input[42] ^= 1
  throws(() => Image.fromEncoded(input), /CRC/)
  throws(() => Image.fromEncoded(png.subarray(0, -12)))
})
test("four-bit Adam7 grayscale uses per-pass filters and a transparent key", () => {
  // Two IDAT chunks, all five filters and an odd number of samples per row.
  const input = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAABEAAAANBAAAAAHY5QdRAAAAAnRSTlMAD+Ys0KkAAABJSURBVHicJca/CcJAFAfgd396XSBwOIF4pUKWsLUL1lbh2Vm+BQLiBMFLZyHqjXADiMiPDBDsJF2Q4Fd9avnVRKa3RPl1rnLe66wyk5W607GdAAAASklEQVQloqxStxjTRdPIbIDty7oUI9WF69Q4Lcxi0nl2ssIxkevqQpUAPgCeWkSEmflg+hDCw3vfWAHAAFoq14vp8L4fd2rAX/sDAApBr9cL3HIAAAAASUVORK5CYII=",
    "base64",
  )
  const pixels = Image.fromEncoded(input).readPixels()
  equal(pixels.length, 17 * 13 * 4)
  for (let i = 0; i < 17 * 13; i++) {
    const sample = (31 * i + 5 * Math.floor(i / 17) + 3) & 15
    const gray = 17 * sample
    deepEqual([...pixels.subarray(4 * i, 4 * i + 4)], [gray, gray, gray, sample === 15 ? 0 : 255])
  }
})
test("a decoded RGBA view owns its bytes and preserves transparent colors", () => {
  const png = encode({ width: 2, height: 2, channels: 4, depth: 8, data: Uint8Array.from(rgba) })
  const bytes = new Uint8Array(png.length + 10)
  bytes.set(png, 3)
  const image = Image.fromEncoded(bytes.subarray(3, -7))
  bytes.fill(0)
  image.toImageData().data.fill(0)
  deepEqual(image.readPixels(), rgba)
})
test("image owns its pixels and snapshots survive subsequent draws", () => {
  const s = new Surface(2, 2),
    c = s.getCanvas()
  c.writePixels(rgba, 2, 2)
  const image = s.makeImageSnapshot()
  c.clear("blue")
  const copy = image.readPixels()
  copy.fill(0)
  deepEqual(image.readPixels(), rgba)
  deepEqual(s.getPixel(0, 0), [0, 0, 255, 255])
  const input = rgba.slice(),
    made = Image.fromRGBA(2, 2, input)
  input.fill(0)
  deepEqual(made.readPixels(), rgba)
  throws(() => image.getPixel(2, 0))
  throws(() => s.getPixel(0, 0.5))
  throws(() => new Surface(0, 0))
  throws(() => new Surface(1e9, 2))
  throws(() => Image.fromRGBA(2, 2, new Uint8Array(4)))
})
test("writePixels clips to the device independently of transform and clip", () => {
  const c = new Canvas(3, 3)
  c.scale(3).clipRect(rect(3, 3, 2, 2))
  ok(c.writePixels(rgba, 2, 2, -1, -1))
  deepEqual(c.getPixel(0, 0), [255, 255, 255, 255])
  equal(c.writePixels(rgba, 2, 2, 3, 3), false)
  throws(() => c.writePixels(rgba, 3, 3))
})
test("writes from shared storage preserve source rows for full and clipped copies", () => {
  for (const dx of [0, 1, -1]) {
    const backing = Uint8ClampedArray.from({ length: 36 }, (_, i) => i + 1)
    const canvas = new Canvas(3, 3, backing)
    const reference = new Canvas(3, 3, backing.slice())
    reference.writePixels(backing.slice(), 3, 3, dx, 1)
    ok(canvas.writePixels(backing, 3, 3, dx, 1))
    deepEqual(canvas.readPixels(), reference.readPixels())
  }
})
test("solid fills honor aligned and unaligned canvas views", () => {
  for (const offset of [1, 4]) {
    const bytes = new Uint8ClampedArray(24).fill(11)
    const canvas = new Canvas(2, 2, bytes.subarray(offset, offset + 16))
    canvas.clear("#10203080")
    deepEqual(canvas.getPixel(1, 1), [16, 32, 48, 128])
    canvas.drawColor("#654321")
    deepEqual(canvas.getPixel(0, 1), [101, 67, 33, 255])
    canvas.clear("#ff000000")
    deepEqual(canvas.readPixels(), new Uint8ClampedArray(16))
    equal(bytes[offset - 1], 11)
    equal(bytes[offset + 16], 11)
  }
})
test("PNG RGBA round trip, subarray offsets, truncated data, CRC and dimensions", () => {
  const image = Image.fromRGBA(2, 2, rgba),
    png = image.encodeToBytes()
  const padded = new Uint8Array(png.length + 8)
  padded.set(png, 4)
  deepEqual(Image.fromEncoded(padded.subarray(4, -4)).readPixels(), rgba)
  deepEqual(Image.fromEncoded(png.slice().buffer).readPixels(), rgba)
  throws(() => Image.fromEncoded(png.slice(0, 31)))
  const broken = png.slice()
  broken[29] ^= 1
  throws(() => Image.fromEncoded(broken))
  const huge = png.slice()
  huge[16] = 0x7f
  throws(() => Image.fromEncoded(huge), RangeError)
})
test("PNG scanlines reset the predictor and preserve RGBA bytes in an independent decoder", () => {
  for (const [width, height] of [
    [1, 97],
    [333, 1],
    [131, 95],
  ]) {
    const input = Uint8Array.from(
      { length: 4 * width * height },
      (_, i) => (i * 137 + Math.floor(i / (4 * width)) * 19) & 255,
    )
    const image = Image.fromRGBA(width, height, input)
    const png = decode(image.encodeToBytes(), { checkCrc: true })
    equal(png.width, width)
    equal(png.height, height)
    equal(png.depth, 8)
    equal(png.channels, 4)
    deepEqual(png.data, input)
  }
})
test("PNG grayscale, grayscale alpha, indexed, RGB, interlaced and 16-bit", () => {
  const check = (channels, depth, data, expected, extra = {}) => {
    const bytes = encode({ width: 2, height: 1, channels, depth, data, ...extra })
    deepEqual([...Image.fromEncoded(bytes).readPixels()], expected)
  }
  check(1, 8, Uint8Array.of(88, 66), [88, 88, 88, 255, 66, 66, 66, 255])
  check(2, 8, Uint8Array.of(123, 40, 90, 0), [123, 123, 123, 40, 90, 90, 90, 0])
  check(3, 8, Uint8Array.of(1, 2, 3, 4, 5, 6), [1, 2, 3, 255, 4, 5, 6, 255])
  check(1, 16, Uint16Array.of(65535, 257), [255, 255, 255, 255, 1, 1, 1, 255])
  check(1, 8, Uint8Array.of(0, 1), [6, 7, 8, 99, 9, 1, 2, 255], {
    palette: [
      [6, 7, 8, 99],
      [9, 1, 2, 255],
    ],
  })
  const data = Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) => i)
  const png = encode({ width: 8, height: 8, data, channels: 4, depth: 8 }, { interlace: "Adam7" })
  deepEqual([...Image.fromEncoded(png).readPixels()], [...data])
})
test("linear filtering weights colors by alpha and respects source rectangles", () => {
  const image = Image.fromRGBA(2, 2, rgba),
    c = new Canvas(5, 5)
  const shader = image.makeShader("clamp", "clamp", "linear")
  deepEqual(unpack(shader.sample(1, 0.5)), [255, 0, 0, 128])
  deepEqual(unpack(image.makeShader("decal").sample(-1, 0)), [0, 0, 0, 0])
  deepEqual(unpack(image.makeShader("repeat").sample(-2, 0)), [255, 0, 0, 255])
  deepEqual(unpack(image.makeShader("mirror").sample(-1, 0)), [255, 0, 0, 255])
  c.drawImageRect(image, rect(0, 0, 1, 1), rect(0, 0, 5, 5), { alpha: 191 }, "linear")
  deepEqual(c.getPixel(4, 4), [255, 0, 0, 191])
  c.clear().drawImageRect(image, rect(-1, -1, 2, 2), rect(0, 0, 4, 4))
  deepEqual(c.getPixel(0, 0), [0, 0, 0, 0])
  deepEqual(c.getPixel(2, 2), [255, 0, 0, 255])
  c.clear().translate(1, 2).drawImage(image, 0, 0)
  deepEqual(c.getPixel(1, 3), [0, 255, 0, 128])
})
test("blur spreads coverage symmetrically without bleeding transparent colors", () => {
  const c = new Canvas(9, 9)
  c.drawRect(rect(4, 4, 1, 1), { color: "red" })
  const image = Image.fromRGBA(9, 9, c.readPixels())
  const soft = image.blur(1)
  deepEqual(soft.getPixel(3, 4), soft.getPixel(4, 5))
  deepEqual(soft.getPixel(4, 4), [255, 0, 0, 41])
  deepEqual(soft.getPixel(0, 0), [0, 0, 0, 0])
  deepEqual(image.blur(0).readPixels(), image.readPixels())
  throws(() => image.blur(-2))
})
test("font bytes, baseline, text advance and glyph outlines", () => {
  const face = Typeface.fromData(fontData)
  const font = new Font(face, 32)
  ok(face.getGlyphID("S") > 0)
  equal(font.withSize(64).measureText("Skia"), font.measureText("Skia") * 2)
  const { ascent, descent } = font.getMetrics()
  ok(ascent < 0 && descent > 0)
  const text = font.getPath("Skia", 4, 32)
  ok(text.computeTightBounds().top > 0)
  const a = new Canvas(90, 48),
    b = new Canvas(90, 48)
  a.drawText("Skia", 4, 32, font, { antiAlias: true })
  b.drawPath(text, { antiAlias: true })
  deepEqual(a.readPixels(), b.readPixels())
  ok(a.readPixels().some((v) => v > 0))
  throws(() => new Font(face, 0))
})

test("a large blur accounts for the transparent area around a tiny image", () => {
  const img = Image.fromRGBA(1, 1, Uint8Array.of(255, 0, 0, 255))
  deepEqual(img.blur(2).getPixel(0, 0), [255, 0, 0, 10])
})
