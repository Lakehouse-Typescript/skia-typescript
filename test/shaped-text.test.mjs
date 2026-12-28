import { test } from "node:test"
import { deepEqual, equal, ok } from "node:assert/strict"
import { readFileSync } from "node:fs"
import { Canvas, Font, Path, Picture, Typeface, rect } from "skia-typescript"

const data = readFileSync(new URL("../examples/space-grotesk-latin-700-normal.woff", import.meta.url))

test("positioned glyph outlines survive vector recording, translation, and replay", () => {
  const font = new Font(Typeface.fromData(data), 24)
  const runs = [
    { text: "A", x: 0 },
    { text: "V", x: 27 },
  ]
  const layout = {
    tracePath(items, path, x, baseline) {
      for (const item of items) path.addPath(font.getPath(item.text, x + item.x, baseline))
    },
  }
  const paint = { color: "#21548a", antiAlias: true }
  const picture = Picture.record(rect(0, 0, 80, 40), (canvas) => {
    equal(canvas.drawShapedText(layout, runs, 3, 28, paint), canvas)
  })
  const expected = new Canvas(160, 80)
  expected.scale(2, 2).drawText("A", 3, 28, font, paint).drawText("V", 30, 28, font, paint)
  const actual = new Canvas(160, 80)
  actual.scale(2, 2).drawPicture(picture)
  ok(actual.readPixels().some(Boolean))
  deepEqual(actual.readPixels(), expected.readPixels())
})

test("text-layout-typescript draws the same outlines as direct path tracing", async (t) => {
  try {
    import.meta.resolve("text-layout-typescript")
  } catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error
    t.skip("Install the optional text-layout-typescript integration to run this comparison")
    return
  }
  const { TextLayout } = await import("text-layout-typescript")
  const engine = new TextLayout([{ id: "space", data }])
  const runs = engine.shape("Vector", { fontSize: 28, letterSpacing: 1.5 })
  const path = new Path()
  engine.tracePath(runs, path, 5, 34)
  const paint = { color: "#21548a", antiAlias: true }
  const actual = new Canvas(140, 48).drawShapedText(engine, runs, 5, 34, paint)
  const expected = new Canvas(140, 48).drawPath(path, paint)
  ok(actual.readPixels().filter(Boolean).length > 600)
  deepEqual(actual.readPixels(), expected.readPixels())
})
