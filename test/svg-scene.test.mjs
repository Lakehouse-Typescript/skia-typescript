import test from "node:test"
import assert from "node:assert/strict"
import { compileSVG, Matrix, Shader, Surface } from "skia-typescript"

test("compiled SVG reuses the source cascade while inheriting each instance separately", () => {
  const scene =
    compileSVG(`<svg viewBox="0 0 40 20"><defs><g id="dot"><circle cx="10" cy="10" r="8"/></g></defs>
    <style>svg > use { fill:currentColor } .second{color:blue}</style>
    <use href="#dot" color="red"/><use href="#dot" class="second" x="20"/></svg>`)
  assert.deepEqual([scene.width, scene.height, scene.hasText], [40, 20, false])
  assert.deepEqual(scene.render().getPixel(10, 10), [255, 0, 0, 255])
  const surface = new Surface(90, 50)
  const canvas = surface.getCanvas()
  canvas.translate(5, 5)
  scene.toPicture({ scale: 2 }).playback(canvas)
  assert.deepEqual(canvas.getTotalMatrix(), Matrix.translate(5, 5))
  assert.deepEqual(surface.makeImageSnapshot().getPixel(65, 25), [0, 0, 255, 255])
  assert.throws(() => scene.draw(canvas, { width: NaN }), /positive/)
  assert.deepEqual(canvas.getTotalMatrix(), Matrix.translate(5, 5))
})

test("linear gradient vector metadata preserves affine sampling and immutable stops", () => {
  const colors = ["#f32", "#08a"],
    positions = [0.2, 0.9]
  const ramp = Shader.linearGradient([1, 5], [13, 30], colors, {
    positions,
    localMatrix: Matrix.scale(3, 2),
  }).withLocalMatrix(new Matrix(1, 0.3, 0.7, 1, 11, -7))
  colors[0] = "green"
  positions[0] = 0.3
  const { x1, y1, x2, y2, stops } = ramp.linearGradientInfo
  assert.equal(stops[0].offset, 0.2)
  assert.throws(() => {
    stops[0].offset = 0.5
  }, TypeError)
  const copy = Shader.linearGradient(
    [x1, y1],
    [x2, y2],
    stops.map((s) => s.color),
    { positions: stops.map((s) => s.offset) },
  )
  for (const p of [
    [1, 2],
    [33, 26],
    [22, 65],
    [50, 24],
    [126, 32],
  ])
    assert.equal(copy.sample(...p), ramp.sample(...p))
  assert.equal(
    Shader.linearGradient([0, 0], [1, 0], colors, { tileMode: "repeat" }).linearGradientInfo,
    undefined,
  )
  assert.equal(Shader.radialGradient([0, 0], 1, colors).linearGradientInfo, undefined)
})
