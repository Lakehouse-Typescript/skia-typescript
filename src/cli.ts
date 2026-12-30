#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { Image, renderSVG, Typeface, type SVGOptions } from "./index.js"

const invokedName = process.argv[1]?.split(/[\\/]/).pop()
const cliName = invokedName === "skia-typescript" ? invokedName : "skia-ts"

const help = `Usage:
  ${cliName} render drawing.svg image.png [options]
  ${cliName} inspect image.png

Use - for stdin or stdout.
  --width N         Set output width in pixels
  --height N        Set output height in pixels
  --scale N         Multiply the output dimensions
  --background CSS  Fill the surface before drawing
  --font FILE       Read a TTF, OTF or WOFF typeface for text
  -h, --help        Show this guide
  --version         Print the installed version

Example:
  ${cliName} render logo.svg logo.png --scale 2`

function main() {
  if (process.argv.length === 3 && process.argv[2] === "--version") {
    console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version)
    return
  }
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
  let message = error instanceof Error ? error.message : String(error)
  if (error instanceof TypeError && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS_")) {
    message = `${message.split(". To specify a positional argument")[0]}\nRun ${cliName} --help for usage.`
  }
  console.error(`${cliName}:`, message)
  process.exitCode = 1
}
