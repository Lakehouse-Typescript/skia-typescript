# Skia TypeScript

Draw paths, text, images and layers in Node.js or a browser. The TypeScript CPU renderer turns vector geometry into RGBA pixels and PNG files. The `skia-ts` command renders static SVG drawings.

[Run locally](#run-locally) · [Draw a PNG](#draw-a-png) · [Feature guide](FEATURES.md) · [Poster source](examples/poster.mjs) · [SVG example](examples/sunset.svg) · [Apache 2.0](LICENSE)

![North Coast, a lighthouse on a headland above a sailboat at sunset](examples/north-coast.png)

## Run locally

Use Node.js 20 or newer. From this checkout, run the following commands.

```sh
npm ci
npm run demo
node dist/cli.js render examples/sunset.svg build/sunset.png --scale 2
node dist/cli.js inspect build/sunset.png
```

The demo writes `build/north-coast.png`. It draws the illustration from paths, uses a repeating tile for the grain and reads the bundled Space Grotesk font. The CLI example produces a 960 × 640 PNG.

Run `npm pack` to create a local archive. In a consuming project, run `npm install /path/to/skia-typescript-0.1.0.tgz`.

## Draw a PNG

```ts
import { writeFile } from "node:fs/promises"
import { Surface, Path, Shader } from "skia-typescript"

const surface = new Surface(480, 320)
const canvas = surface.getCanvas()
canvas.clear("#123d51")

const sunset = Shader.linearGradient([0, 44], [0, 276], ["#fa7049", "#ffe198"])
canvas.drawCircle(240, 160, 116, { shader: sunset, antiAlias: true })
const ridge = Path.fromSVGString("M0 238 L132 164 L209 230 L352 140 L480 215 V320 H0 Z")
canvas.drawPath(ridge, { color: "#187879", antiAlias: true })

await writeFile("sunset.png", surface.encodeToBytes())
```

A surface owns the pixels. Its canvas tracks the transform and clip. Each draw takes a `Paint` or an options object. Call `makeImageSnapshot()` to keep an independent image while you continue drawing.

### Reuse the same canvas

Add a frame to the sunset above. `withSave` restores the original transform and clip when the callback finishes. The drawing stays on the surface.

```ts
import { rect } from "skia-typescript"

canvas.withSave((local) => {
  local.translate(12, 12)
  local.drawRoundRect(rect(0, 0, 456, 296), 10, 10, {
    color: "white",
    style: "stroke",
    strokeWidth: 2,
    antiAlias: true,
  })
})
const framed = surface.makeImageSnapshot()
canvas.clear("#123d51")
await writeFile("framed.png", framed.encodeToBytes())
```

For a sequence of drawings, create the surface once, save each finished frame, and clear the canvas before drawing the next one.

## Display pixels in a browser

`Image.fromImageData({ width, height, data })` copies packed RGBA bytes from a canvas or an image processor. Use `image.toImageData()` to send a snapshot to OpenCV, ImageMagick or FFmpeg while keeping the original image intact.

Use `Image.fromEncoded()` to load a PNG directly. This example expands an interlaced palette or grayscale image into an 8-bit RGBA PNG and preserves transparency in both Node.js and a browser.

```ts
import { Image } from "skia-typescript"

export function normalizePng(bytes: Uint8Array) {
  return Image.fromEncoded(bytes).encodeToBytes()
}
```

Bundle the ESM entry point with your application. This example uses a canvas element named `preview`.

```ts
import { renderSVG } from "skia-typescript"

const svg = '<svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="36" fill="coral"/></svg>'
const image = renderSVG(svg, { scale: 3 })
const element = document.querySelector<HTMLCanvasElement>("#preview")!
element.width = image.width
element.height = image.height
const pixels = new ImageData(image.readPixels(), image.width, image.height)
element.getContext("2d")!.putImageData(pixels, 0, 0)
```

## Render from the command line

```sh
skia-ts render drawing.svg drawing.png --width 1200 --background white
skia-ts render labels.svg labels.png --font typeface.ttf
skia-ts render - - --scale 2 < drawing.svg > drawing.png
skia-ts inspect drawing.png
```

One dimension preserves the input aspect ratio. Two dimensions set the output viewport. Scale multiplies both dimensions. Use a local TTF, OTF or WOFF file for text. Both `skia-ts` and `skia-typescript` run the same command.

## Development

| Command                | What it checks                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------- |
| `npm test`             | Strict TypeScript build, a typed consumer, rendering, image codecs and the CLI          |
| `npm run test:parity`  | Local pixel comparisons with CanvasKit software surfaces                                |
| `npm run test:package` | Isolated archive install, types, CLI, poster reproduction and a bundled Chromium render |
| `npm run format`       | Source, example, configuration and guide formatting                                     |

The package check uses Playwright's Chromium or a locally installed Google Chrome. Run `npx playwright install chromium` to install the Playwright browser. The reference and browser checks run locally on demand.

## Design and licensing

This independent implementation follows the [Skia drawing model](https://skia.org/docs/user/api/). The rendering algorithms live in TypeScript. JavaScript libraries provide PNG coding, OpenType parsing, color names, XML parsing and SVG path normalization. [CanvasKit](https://skia.org/docs/user/modules/canvaskit/) supplies the development reference.

The package uses the [Apache License 2.0](LICENSE). The sample includes [Space Grotesk](https://github.com/floriankarsten/space-grotesk) Bold, Latin subset from Fontsource, under the [SIL Open Font License 1.1](examples/OFL.txt).
