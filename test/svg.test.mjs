import test from "node:test"
import { deepEqual, match, throws, ok, equal } from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { renderSVG, Typeface, Image } from "skia-typescript"

const svg = `<svg viewBox="0 0 40 20" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="g"><stop stop-color="#ff0000"/><stop offset="100%" style="stop-color:blue"/></linearGradient>
    <clipPath id="clip"><circle cx="20" cy="10" r="8"/></clipPath>
    <rect id="tile" width="40" height="20" fill="url(#g)"/>
  </defs>
  <g opacity=".5" clip-path="url(#clip)"><use href="#tile"/><use href="#tile"/></g>
</svg>`

test("local gradients, clips, group opacity and reuse", () => {
  const image = renderSVG(svg, { width: 80 })
  equal(image.height, 40)
  deepEqual(image.getPixel(2, 2), [0, 0, 0, 0])
  deepEqual(image.getPixel(40, 20), [126, 0, 129, 128])
  ok(image.getPixel(29, 20)[0] > image.getPixel(51, 20)[0])
})
test("viewBox origin, alignment, fill inheritance, style priority and transforms", () => {
  const image = renderSVG(
    `<svg width="60" height="60" viewBox="10 20 60 30" color="red">
    <g transform="translate(20,20) scale(2)" fill="currentColor">
      <polygon points="0,0 10,0 10,10 0,10"/>
      <path d="M10 0h5v10h-5Z" fill="red" style="fill: #00f"/>
    </g>
    </svg>`,
    { background: "white" },
  )
  deepEqual(image.getPixel(25, 18), [255, 0, 0, 255])
  deepEqual(image.getPixel(35, 18), [0, 0, 255, 255])
  deepEqual(image.getPixel(25, 13), [255, 255, 255, 255])
})
test("radial gradient, even-odd path, stroke dashes and SVG text", () => {
  const typeface = new Typeface(readFileSync("examples/space-grotesk-latin-700-normal.woff"))
  const image = renderSVG(
    `<svg width="80" height="60">
    <radialGradient id="r"><stop stop-color="white"/><stop offset="1" stop-color="blue"/></radialGradient>
    <ellipse cx="16" cy="16" rx="12" ry="8" fill="url(#r)"/>
    <path fill-rule="evenodd" d="M40 10H70V30H40Z M50 15H60V25H50Z"/>
    <line x1="10" y1="36" x2="60" y2="36" stroke="red" stroke-width="4" stroke-dasharray="4 2"/>
    <text x="40" y="58" text-anchor="middle" font-size="20">Type</text>
    </svg>`,
    { typeface },
  )
  ok(image.getPixel(16, 16)[0] > 220)
  equal(image.getPixel(55, 18)[3], 0)
  equal(image.getPixel(42, 18)[3], 255)
  equal(image.getPixel(11, 36)[3], 255)
  equal(image.getPixel(14, 36)[3], 0)
  ok(
    image
      .readPixels()
      .slice(80 * 4 * 41)
      .some((v) => v !== 0),
  )
})
test("invalid XML, external references, invalid lengths and circular use fail clearly", () => {
  for (const source of [
    "<svg>",
    "<root/>",
    '<svg width="10bad"/>',
    '<svg viewBox="0 0 -1 5"/>',
    '<svg><use href="https://example.com/a"/></svg>',
    '<svg><g id="a"><use href="#a"/></g></svg>',
    "<svg><script>0</script></svg>",
    "<svg><text>letters</text></svg>",
    "<!DOCTYPE svg><svg/>",
  ])
    throws(() => renderSVG(source), undefined, source)
})
test("CLI renders and inspects data via pipes and keeps errors on stderr", () => {
  const run = (args, input) => spawnSync(process.execPath, ["dist/cli.js", ...args], { input })
  const png = run(["render", "-", "-", "--scale", "2"], svg)
  equal(png.status, 0, png.stderr.toString())
  equal(Image.fromEncoded(png.stdout).width, 80)
  const inspected = run(["inspect", "-"], png.stdout)
  deepEqual(JSON.parse(inspected.stdout), { format: "PNG", width: 80, height: 40 })
  const bad = run(["render", "-", "-", "--width", "-5"], svg)
  ok(bad.status > 0)
  equal(bad.stdout.length, 0)
  match(bad.stderr.toString(), /width/)
  match(run(["--help"]).stdout.toString(), /skia-ts render/)
})
