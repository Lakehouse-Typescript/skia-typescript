import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { ok, equal, deepEqual } from "node:assert/strict"
import { buildSync } from "esbuild"
import { chromium } from "playwright"

const cwd = mkdtempSync(join(tmpdir(), "skia-typescript-consumer-"))
const run = (file, args) => execFileSync(file, args, { cwd, encoding: "utf8" })
try {
  const [tar] = JSON.parse(
    execFileSync("npm", ["pack", "--silent", "--json", "--pack-destination", cwd], { encoding: "utf8" }),
  )
  const files = new Set(tar.files.map((f) => f.path))
  for (const file of [
    "dist/index.js",
    "dist/index.d.ts",
    "dist/cli.js",
    "README.md",
    "FEATURES.md",
    "LICENSE",
    "examples/space-grotesk-latin-700-normal.woff",
    "examples/OFL.txt",
    "examples/poster.mjs",
    "examples/sunset.svg",
  ])
    ok(files.has(file), file)
  ok(![...files].some((file) => /^(?:src|test|scripts|node_modules)\//.test(file)))
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "consumer", private: true, type: "module" }),
  )
  run("npm", [
    "install",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    "--prefer-offline",
    join(cwd, tar.filename),
  ])
  writeFileSync(join(cwd, "consumer.ts"), readFileSync("test/api.ts"))
  run(resolve("node_modules/.bin/tsc"), [
    "--noEmit",
    "--strict",
    "--target",
    "es2022",
    "--module",
    "nodenext",
    "consumer.ts",
  ])
  const bin = (name) => join(cwd, "node_modules/.bin", name)
  const examples = join(cwd, "node_modules/skia-typescript/examples")
  run(bin("skia-ts"), ["render", join(examples, "sunset.svg"), "scene.png", "--scale", "0.5"])
  deepEqual(JSON.parse(run(bin("skia-typescript"), ["inspect", "scene.png"])), {
    format: "PNG",
    width: 240,
    height: 160,
  })
  run(process.execPath, [join(examples, "poster.mjs"), "poster.png"])
  deepEqual(readFileSync(join(cwd, "poster.png")), readFileSync("examples/north-coast.png"))
  console.log(
    `Installed ${tar.filename} (${tar.size} bytes), typechecked the public API and reproduced the poster and CLI output.`,
  )

  const bundle = buildSync({
    absWorkingDir: cwd,
    entryPoints: ["skia-typescript"],
    bundle: true,
    platform: "browser",
    format: "iife",
    globalName: "Skia",
    minify: true,
    write: false,
  }).outputFiles[0]
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: "chrome" })
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: bundle.text })
    const input = {
      font: readFileSync(join(examples, "space-grotesk-latin-700-normal.woff")).toString("base64"),
      svg: readFileSync(join(examples, "sunset.svg"), "utf8"),
    }
    const result = await page.evaluate(async ({ svg, font }) => {
      const { Surface, Image: Raster, Typeface, Font, renderSVG } = Skia
      const face = Typeface.fromData(Uint8Array.from(atob(font), (v) => v.charCodeAt(0)))
      const surface = new Surface(240, 160),
        c = surface.getCanvas()
      c.drawImage(renderSVG(svg, { scale: 0.5 }), 0, 0)
      const png = surface.encodeToBytes()
      const roundtrip = Raster.fromEncoded(png)
      const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }))
      const ctx = document.createElement("canvas").getContext("2d")
      ctx.drawImage(bitmap, 0, 0)
      const sun = Array.from(ctx.getImageData(110, 67, 1, 1).data)
      c.clear().drawText("Hello", 2, 28, new Font(face, 26), { antiAlias: true })
      return {
        width: bitmap.width,
        height: bitmap.height,
        sun,
        decoded: roundtrip.getPixel(110, 67),
        fromBrowser: btoa(String.fromCharCode(...png)),
        textPixels: c.readPixels().filter((x) => x > 0).length,
      }
    }, input)
    equal(result.width, 240)
    equal(result.height, 160)
    ok(result.sun[0] > 220 && result.sun[1] < 185)
    deepEqual(result.sun, result.decoded)
    deepEqual(Buffer.from(result.fromBrowser, "base64"), readFileSync(join(cwd, "scene.png")))
    ok(result.textPixels > 150)
    console.log(
      `Verified PNG bytes, browser decoding, SVG and WOFF text in Chromium ${browser.version()} (${bundle.contents.length} bundled bytes).`,
    )
  } finally {
    await browser.close()
  }
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
