import test from "node:test"
import assert from "node:assert/strict"
import { compileSVG, Shader, Surface } from "skia-typescript"

function replay(scene) {
  const surface = new Surface(scene.width, scene.height)
  scene.toPicture().playback(surface.getCanvas())
  return surface.makeImageSnapshot()
}

test("gradient stops inherit color from their definition tree across href and picture replay", () => {
  const scene = compileSVG(`<svg width="50" height="30" color="red">
    <style>.palette { color: #008080 }</style>
    <defs class="palette">
      <linearGradient id="base">
        <stop offset=".25" stop-color="currentColor"/>
        <stop offset=".75" stop-color="white"/>
      </linearGradient>
      <g color="blue">
        <radialGradient id="disk"><stop stop-color="currentColor"/></radialGradient>
      </g>
    </defs>
    <linearGradient id="alias" href="#base" color="yellow"/>
    <rect width="50" height="10" color="green" fill="url(#base)"/>
    <rect y="10" width="50" height="10" fill="url(#alias)"/>
    <rect y="20" width="50" height="10" fill="url(#disk)"/>
  </svg>`)
  for (const image of [scene.render(), replay(scene)]) {
    for (const y of [5, 15]) {
      assert.deepEqual(image.getPixel(2, y), [0, 128, 128, 255])
      assert.deepEqual(image.getPixel(47, y), [255, 255, 255, 255])
    }
    assert.deepEqual(image.getPixel(25, 25), [0, 0, 255, 255])
  }
})

test("referenced clips inherit their own clip rule and visibility", () => {
  const scene = compileSVG(`<svg width="40" height="20">
    <defs clip-rule="evenodd">
      <clipPath id="frame"><path d="M0 0H20V20H0Z M5 5H15V15H5Z"/></clipPath>
      <g visibility="hidden">
        <clipPath id="mask"><rect x="20" width="20" height="20"/></clipPath>
      </g>
    </defs>
    <rect width="40" height="20" fill="red" clip-path="url(#frame)"/>
    <rect width="40" height="20" fill="blue" clip-path="url(#mask)"/>
  </svg>`)
  for (const image of [scene.render(), replay(scene)]) {
    assert.deepEqual(image.getPixel(2, 10), [255, 0, 0, 255])
    assert.deepEqual(image.getPixel(10, 10), [0, 0, 0, 0])
    assert.deepEqual(image.getPixel(30, 10), [0, 0, 0, 0])
  }
})

test("dense gradient ramps select the last stop at each hard edge and extend the ends", () => {
  const positions = Array.from({ length: 128 }, (_, i) => (Math.floor(i / 4) + 1) / 64)
  const colors = positions.map((_, i) => 0xff000000 + (i << 16))
  const ramp = Shader.linearGradient([0, 0], [1, 0], colors, { positions })
  assert.equal(ramp.sample(0, 0), colors[0])
  assert.equal(ramp.sample(1, 0), colors.at(-1))
  for (let i = 3; i < positions.length; i += 4) {
    assert.equal(ramp.sample(positions[i], 0), colors[i])
    assert.equal(ramp.sample(positions[i] - 1 / 1024, 0), colors[i - 3])
  }
})
