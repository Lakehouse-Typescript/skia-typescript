# Skia TypeScript - Render 2D graphics and text to PNG on the CPU

Draw a poster in TypeScript and save it as a PNG, or read the RGBA pixels directly. This independent CPU renderer follows the [Skia drawing model](https://skia.org/docs/user/api/) in Node.js and browsers.

Node.js 20+ · [Quick start](#quick-start) · [Install from source](#install-from-source) · [CLI](#command-line) · [Features](https://github.com/Lakehouse-Typescript/skia-typescript/blob/main/FEATURES.md) · [Canvas and browser guide](GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

![North Coast, a lighthouse on a headland above a sailboat at sunset](examples/north-coast.png)

<a id="run-locally"></a>

## Quick start

From the repository root, render the [North Coast poster](examples/poster.mjs) with the drawing API and a [sunset SVG](examples/sunset.svg) with the CLI.

```sh
npm ci
npm run demo
node dist/cli.js render examples/sunset.svg build/sunset.png --scale 2
node dist/cli.js inspect build/sunset.png
```

You’ll find both images in `build/`.

- `north-coast.png` is the poster above. The demo draws it with paths, a repeating grain texture and the bundled Space Grotesk font.
- `sunset.png` is the SVG rendered at twice its original size. The inspection command reports 960 × 640 pixels.

## Draw a PNG

Save this as `sunset.mjs` in the repository root and run `node sunset.mjs`. A circle filled with a gradient makes the sun. A single path draws the ridge in front of it.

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

Open `sunset.png` in the repository root to see the 480 × 320 image. To use the library in another project, create a local archive with `npm pack`.

## Command line

After `npm run build`, use `node dist/cli.js --help` for options or `node dist/cli.js --version` to check the version. The installed command is `skia-ts`.

Use `--scale 2` for a double-resolution export, then compare its pixel dimensions with the original using `inspect`. The [pixel exchange example](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs/blob/main/docs/guides/independent-packages.md#exchange-rgba-frames) checks colors across renderers.

[Browser canvas](GUIDE.md#display-pixels-in-a-browser) · [Command line](GUIDE.md#render-from-the-command-line) · [Font license](examples/OFL.txt)

## Install from source

### Run the local CLI

After `npm install` and `npm run build` in the repository root, use these commands to see the options and version for `skia-ts`.

```sh
npm run --silent cli -- --help
npm run --silent cli -- --version
```

### Test the npm archive

Pack the checkout and install the archive in a temporary project. The final command prints the version of `skia-ts` from that project.

```sh
npm install
app=$(mktemp -d)
npm pack --silent --pack-destination "$app"
npm --prefix "$app" install "$app"/*.tgz
"$app/node_modules/.bin/skia-ts" --version
```
