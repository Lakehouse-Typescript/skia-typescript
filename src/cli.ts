#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { Image, renderSVG, Typeface, type SVGOptions } from "./index.js"

const help = `skia-ts render drawing.svg image.png [options]
skia-ts inspect image.png

Use - for stdin or stdout.
  --width N         Set output width in pixels
  --height N        Set output height in pixels
  --scale N         Multiply the output dimensions
  --background CSS  Fill the surface before drawing
  --font FILE       Read a TTF, OTF or WOFF typeface for text
  --help            Show this guide`

function main() {
  const { values, positionals: args } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      width: { type: "string" },
      height: { type: "string" },
      scale: { type: "string" },
      background: { type: "string" },
      font: { type: "string" },
    },
  })
  if (values.help || !args.length) {
    console.log(help)
    return
  }
  const [command, input, output] = args
  const read = () => readFileSync(input === "-" ? 0 : input)
  if (command === "inspect" && args.length === 2) {
    const image = Image.fromEncoded(read())
    console.log(JSON.stringify({ format: "PNG", width: image.width, height: image.height }))
    return
  }
  if (command !== "render" || args.length !== 3) throw new Error(help)
  const options: SVGOptions = { background: values.background }
  for (const key of ["width", "height", "scale"] as const)
    if (values[key] !== undefined) {
      const n = Number(values[key])
      if (!Number.isFinite(n) || n <= 0) throw new RangeError(`Expected a positive --${key}`)
      options[key] = n
    }
  if (values.font) options.typeface = Typeface.fromData(readFileSync(values.font))
  const image = renderSVG(read().toString("utf8"), options)
  writeFileSync(output === "-" ? 1 : output, image.encodeToBytes())
}
try {
  main()
} catch (error) {
  console.error("skia-ts:", error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
