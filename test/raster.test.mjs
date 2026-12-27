import test from "node:test"
import { deepEqual, equal, throws, ok } from "node:assert/strict"
import {
  makeSurface,
  Canvas,
  Paint,
  Path,
  Matrix,
  Shader,
  ColorFilter,
  rect,
  parseColor,
  unpack,
  blend,
  blendModes,
  argb,
  rgba,
} from "skia-typescript"

const red = [255, 0, 0, 255],
  blue = [0, 0, 255, 255],
  clear = [0, 0, 0, 0]
const sumAlpha = (c) => c.readPixels().reduce((s, v, i) => s + (i % 4 === 3 ? v / 255 : 0), 0)
test("ARGB colors, CSS alpha, names, bytes, validation", () => {
  equal(parseColor("RebeccaPurple"), 0xff663399)
  equal(parseColor("#a2f8"), 0x88aa22ff)
  equal(parseColor("#ff000080"), argb(128, 255, 0, 0))
  equal(parseColor("rgba(255, 0, 0, 0.5)"), rgba(255, 0, 0, 128))
  equal(parseColor("rgb(100% 0% 0% / 50%)"), 0x80ff0000)
  equal(parseColor(-1), 0xffffffff)
  deepEqual(unpack(parseColor([3, 2, 1])), [3, 2, 1, 255])
  throws(() => parseColor("unknown"))
  throws(() => parseColor("#08"))
  throws(() => parseColor(0x100000000))
  throws(() => parseColor([NaN, 0, 1]))
  throws(() => new Paint({ strokeWidth: -1 }))
  throws(() => new Paint().setDash([1, 2, 3]))
  throws(() => new Paint().setDash([0, 1]))
  throws(() => new Paint({ blendMode: "unknown" }))
})
test("compositing uses premultiplied alpha and handles transparent destinations", () => {
  equal(blendModes.length, 29)
  deepEqual(blend("#ff000080", "blue"), [128, 0, 127, 255])
  deepEqual(blend("#f008", "blue", "srcIn"), [255, 0, 0, 136])
  deepEqual(blend("red", "blue", "xor"), clear)
  deepEqual(blend("red", "blue", "multiply"), [0, 0, 0, 255])
  deepEqual(blend("red", "blue", "screen"), [255, 0, 255, 255])
  deepEqual(blend("#0080ff80", "#ff800080", "modulate"), [0, 64, 0, 64])
  deepEqual(blend("#ffff00aa", "#00ffffaa", "plus"), [170, 255, 170, 255])
  for (const mode of blendModes) deepEqual(blend(0, 0, mode), clear, mode)
})
test("paint copy is independent, colors and transforms are per draw", () => {
  const s = makeSurface(10, 10),
    c = s.getCanvas(),
    p = new Paint({ color: "red", dash: { intervals: [1, 2] } })
  c.drawRect(rect(0, 0, 5, 5), p)
  const q = p.copy().setColor("blue")
  p.dash.intervals[0] = 7
  deepEqual(q.dash.intervals, [1, 2])
  c.translate(5, 5).drawRect(rect(0, 0, 5, 5), q)
  deepEqual(s.getPixel(0, 0), red)
  deepEqual(s.getPixel(5, 5), blue)
  deepEqual(s.getPixel(3, 6), clear)
  c.scale(0).drawCircle(0, 0, 50, q)
  deepEqual(s.getPixel(0, 0), red)
  c.clear("blue")
  equal(sumAlpha(c), 100)
})
test("save and restore isolate the clip and matrix across exceptions", () => {
  const c = new Canvas(8, 8)
  equal(c.save(), 1)
  c.translate(1, 1)
    .clipRect(rect(0, 0, 4, 4))
    .resetMatrix()
    .clear("red")
  throws(
    () =>
      c.withSave((inner) => {
        inner
          .translate(20, 30)
          .clipRect(rect(0, 0, 3, 3))
          .clear("blue")
        throw new Error("stop")
      }),
    /stop/,
  )
  deepEqual(c.getTotalMatrix(), Matrix.identity)
  equal(c.getSaveCount(), 2)
  c.clipRect(rect(2, 2, 2, 2), "difference").drawColor("blue")
  deepEqual(c.getPixel(0, 0), clear)
  deepEqual(c.getPixel(1, 1), blue)
  deepEqual(c.getPixel(3, 3), red)
  c.restoreToCount(0).restore().drawColor("red")
  equal(c.getSaveCount(), 1)
  equal(sumAlpha(c), 64)
})
test("saveLayer composites the group once and snapshots the paint", () => {
  const s = makeSurface(10, 10),
    c = s.getCanvas(),
    p = new Paint({ alpha: 128 })
  c.clear("white")
  const n = c.saveLayer(p)
  p.setAlpha(255)
  c.drawRect(rect(0, 0, 6, 10), { color: "red" }).drawRect(rect(4, 0, 6, 10), { color: "red" })
  deepEqual(s.getPixel(5, 5), [255, 255, 255, 255])
  c.restoreToCount(n)
  deepEqual(c.getPixel(1, 1), [255, 127, 127, 255])
  deepEqual(c.getPixel(5, 1), c.getPixel(1, 1))
})
test("fractional clip applies once to isolated draws and clear honors coverage", () => {
  const c = new Canvas(3, 1)
  c.clipRect(rect(0.5, 0, 2, 1), "intersect", true)
  c.saveLayer()
  c.clear("red").clear("blue").restore()
  deepEqual(c.getPixel(0, 0), [0, 0, 255, 128])
  deepEqual(c.getPixel(1, 0), blue)
  c.clear(0)
  deepEqual(c.getPixel(0, 0), [0, 0, 255, 64])
  deepEqual(c.getPixel(1, 0), clear)
})
test("winding and inverse rasterization match containment for pixel centers", () => {
  for (const rule of ["winding", "evenOdd", "inverseWinding", "inverseEvenOdd"]) {
    const c = new Canvas(17, 19)
    const p = new Path()
      .addRect(rect(-3, 1, 15, 10))
      .addRect(rect(5, 4, 4, 12))
      .setFillType(rule)
    c.drawPath(p, { color: "red" })
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++)
        deepEqual(c.getPixel(x, y), p.contains(x + 0.5, y + 0.5) ? red : clear)
  }
  const c = new Canvas(4, 5)
  c.drawPath(new Path().setFillType("inverseWinding"), {})
  equal(sumAlpha(c), 20)
})
test("stroke union, miter limit, bevel, round joins, caps, dashes and hairlines", () => {
  const c = new Canvas(28, 28),
    box = rect(6, 6, 16, 16)
  const p = new Paint({ style: "stroke", color: "red", strokeWidth: 6 })
  c.drawRect(box, p)
  equal(sumAlpha(c), 22 ** 2 - 10 ** 2)
  deepEqual(c.getPixel(3, 3), red)
  c.clear().drawRect(box, p.setStrokeMiter(1))
  deepEqual(c.getPixel(3, 3), clear)
  c.clear().drawRect(box, p.setStrokeJoin("round"))
  deepEqual(c.getPixel(3, 3), clear)
  deepEqual(c.getPixel(4, 4), red)
  c.clear().drawRect(box, p.setStyle("strokeAndFill").setAlpha(128))
  deepEqual(c.getPixel(6, 6), [255, 0, 0, 128])
  c.clear().drawLine(6, 8, 16, 8, p.setAlpha(255).setStrokeCap("square"))
  equal(sumAlpha(c), 16 * 6)
  c.clear().drawLine(6, 8, 16, 8, p.setStrokeCap("round"))
  ok(sumAlpha(c) > 80 && sumAlpha(c) < 96)
  c.clear().drawLine(0, 10, 28, 10, p.setStrokeCap("butt").setStrokeWidth(2).setDash([4, 3], -1))
  for (let x = 0; x < 28; x++) deepEqual(c.getPixel(x, 10), x % 7 >= 1 && x % 7 <= 4 ? red : clear)
  c.clear().scale(3).drawLine(1, 4, 7, 4, { color: "red" })
  equal(sumAlpha(c), 18)
})
test("antialias coverage integrates area and does not double-paint overlaps", () => {
  const c = new Canvas(100, 100)
  c.drawCircle(50, 50, 30, { antiAlias: true, color: "blue" })
  ok(Math.abs(sumAlpha(c) - Math.PI * 900) < 4)
  c.clear().drawRect(rect(10.25, 20, 40, 30), {
    antiAlias: true,
    color: "#f008",
    style: "strokeAndFill",
    strokeWidth: 4,
  })
  deepEqual(c.getPixel(10, 20), [255, 0, 0, 136])
  deepEqual(c.getPixel(8, 20), [255, 0, 0, 102])
})
test("line, point arrays, arc sectors and transformed strokes", () => {
  const c = new Canvas(20, 20)
  c.drawPoints(
    "points",
    [
      [3, 3],
      [9, 9],
    ],
    { color: "red", strokeWidth: 4 },
  )
  equal(sumAlpha(c), 32)
  c.clear().drawArc(rect(0, 0, 20, 20), 0, 90, true, { color: "blue" })
  deepEqual(c.getPixel(12, 12), blue)
  deepEqual(c.getPixel(8, 12), clear)
  c.clear().scale(2, 1).drawLine(5, 2, 5, 15, { strokeWidth: 2 })
  equal(sumAlpha(c), 52)
})
test("gradient tiling, stops, local matrices, alpha modulation and filters", () => {
  const make = (mode) => Shader.linearGradient([0, 0], [10, 0], ["black", "white"], { tileMode: mode })
  equal(make("decal").sample(-5, 0), 0)
  equal(make("clamp").sample(-5, 0), 0xff000000)
  equal(make("repeat").sample(-2, 0), 0xffcccccc)
  equal(make("mirror").sample(-2, 0), 0xff333333)
  equal(make("clamp").withLocalMatrix(Matrix.translate(9, 2)).sample(14, 2), 0xff808080)
  const hard = Shader.linearGradient([0, 0], [1, 0], ["red", "red", "blue", "blue"], {
    positions: [0, 0.5, 0.5, 1],
  })
  equal(hard.sample(0.5, 0), parseColor("blue"))
  throws(() => Shader.radialGradient([0, 0], 3, ["red"]))
  throws(() => Shader.sweepGradient([0, 0], ["red", "blue"], { positions: [1, 0] }))
  const c = new Canvas(5, 5)
  const swap = ColorFilter.matrix([0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0])
  c.translate(2, 0).drawPaint({ shader: hard, alpha: 128, colorFilter: swap })
  deepEqual(c.getPixel(0, 0), [0, 0, 255, 128])
  deepEqual(c.getPixel(4, 0), [255, 0, 0, 128])
})

test("binary half-pixel ties preserve hairlines along the top and left edges", () => {
  const c = new Canvas(8, 8)
  c.drawLine(0, 0, 7, 0, { color: "red" }).drawLine(0, 1, 0, 8, { color: "blue", strokeWidth: 1 })
  deepEqual(c.getPixel(3, 0), red)
  deepEqual(c.getPixel(0, 4), blue)
  c.clear().drawPoint(0, 0, { color: "red" })
  deepEqual(c.getPixel(0, 0), red)
  c.clear().drawRect(rect(0.5, 0.5, 3, 3), { color: "blue" })
  deepEqual(c.getPixel(0, 0), clear)
  deepEqual(c.getPixel(3, 3), blue)
})
