# Skia TypeScript — 2D graphics and PNG rendering

Draw paths, text and images on a CPU canvas in Node.js or a browser. This independent TypeScript renderer follows the [Skia drawing model](https://skia.org/docs/user/api/) and turns vector geometry into RGBA pixels or PNG files.

Node.js 20+ · [Quick start](#quick-start) · [Features](https://github.com/Lakehouse-Typescript/skia-typescript/blob/main/FEATURES.md) · [Canvas and browser guide](GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

![North Coast, a lighthouse on a headland above a sailboat at sunset](examples/north-coast.png)

<a id="run-locally"></a>

## Quick start

From the checkout, render the [poster](examples/poster.mjs) and a [sample SVG](examples/sunset.svg).

```sh
npm ci
npm run demo
node dist/cli.js render examples/sunset.svg build/sunset.png --scale 2
node dist/cli.js inspect build/sunset.png
```

The demo writes `build/north-coast.png` using paths, a repeating grain texture and the bundled Space Grotesk font. The CLI renders a 960 × 640 PNG.

## Draw a PNG

Save this as `sunset.mjs` and run `node sunset.mjs` in the built checkout.

```js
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

Open `sunset.png` to see the gradient sun and mountain ridge. Use `npm pack` to build a local archive.

[Browser canvas](GUIDE.md#display-pixels-in-a-browser) · [Command line](GUIDE.md#render-from-the-command-line) · [Font license](examples/OFL.txt)
