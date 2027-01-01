# Drawing guide

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI](README.md#command-line) · [Guide](GUIDE.md)

[Coordinates and paint](#coordinates-and-paint) · [Geometry and canvas state](#geometry-and-canvas-state) · [Record and replay](#record-and-replay) · [Shading and compositing](#shading-and-compositing) · [Pixels and images](#pixels-and-images) · [Type](#type) · [Static SVG](#static-svg) · [Reference checks](#reference-checks)

The ESM entry point exports short names such as `Surface`, `Canvas`, `Path`, `Paint`, `Image`, `Matrix` and `Font`, plus corresponding names such as `SkSurface` and `SkPath`. Each pair refers to the same class. The API covers a CPU raster subset of [Skia](https://skia.org/docs/user/api/) with TypeScript options and ordinary garbage-collected objects.

## Coordinates and paint

- The origin is at the top left. Positive x points right and positive y points down. Angles use clockwise degrees.
- `rect(x, y, width, height)` and `ltrb(left, top, right, bottom)` create rectangles. A point is an `[x, y]` pair.
- Colors accept packed `0xAARRGGBB`, RGB or RGBA byte arrays, CSS names, `transparent`, RGB and RGBA hex, and numeric or percentage `rgb()` and `rgba()`. CSS hex puts alpha last. Paint alpha uses bytes. `setAlphaf()` takes a fraction.
- A fresh paint is opaque black, fill style, source-over, with binary pixel coverage. Set `antiAlias: true` for smooth edges. A stroke width of zero creates a one-device-pixel hairline.
- Styles include `fill`, `stroke` and `strokeAndFill`. Caps include `butt`, `round` and `square`. Joins include `miter`, `round` and `bevel`. The miter limit defaults to four. Dash intervals alternate positive on and off lengths.

```ts
import { Surface, Paint, Path, PathMeasure, rect } from "skia-typescript"

const surface = new Surface(240, 140)
const canvas = surface.getCanvas()
const path = new Path().moveTo(12, 100).cubicTo(80, -20, 132, 175, 220, 24)
const pen = new Paint({ antiAlias: true, color: "#ec633c", style: "stroke" })
pen.setStrokeWidth(5).setStrokeCap("round").setDash([12, 9])
canvas.withSave((c) => {
  c.clipRect(rect(10, 10, 220, 120))
  c.drawPath(path, pen)
})
const measure = new PathMeasure(path)
const midpoint = measure.getPosTan(measure.getLength() / 2)
if (midpoint) canvas.drawCircle(...midpoint.position, 6, { color: "navy", antiAlias: true })
```

## Geometry and canvas state

`Path` builds contours from moves, lines, quadratics, weighted conics, cubics and close verbs. Add polygons, rectangles, round rectangles, arcs, circles and ovals. Use `cw` and `ccw` to set contour direction. The fill rules are `winding`, `evenOdd`, `inverseWinding` and `inverseEvenOdd`.

`getBounds()` includes control points. `computeTightBounds()` evaluates curve extrema. `contains()` tests filled geometry. `PathMeasure` works on one contour at a time, supports distance, position, unit tangent and subpath extraction, and advances with `nextContour()`. Its default flattening tolerance is 0.01 local units. SVG path import accepts absolute, relative, smooth and elliptical arc commands. Export approximates rational conics with line segments at the supplied tolerance.

`Matrix` represents affine transforms. `A.concat(B)` maps through B and then A. A canvas concatenates each transform on the right. `save()` returns the prior save count. Use `restoreToCount(count)` to unwind nested saves. `withSave()` restores state after a synchronous callback, including on exceptions. Clip intersections and differences stay in device space as the transform changes.

`saveLayer(paint)` isolates subsequent draws on transparent pixels. `restore()` combines the group using the saved alpha, color filter and blend mode. `clear()` replaces pixels inside the clip and uses device coordinates. `drawColor()` applies a blend mode to the clip.

## Record and replay

Use `Picture.record()` to capture drawing commands and draw them repeatedly at the destination resolution. A recording copies paths and paints. Its bounds describe the expected drawing area. Set an explicit clip for a hard boundary. Use `PictureRecorder.beginRecording()` and `finishRecordingAsPicture()` for a recording that spans several calls.

```ts
import { Picture, Surface, Matrix, rect } from "skia-typescript"

const badge = Picture.record(rect(0, 0, 32, 32), (c) => {
  c.drawCircle(16, 16, 15, { color: "tomato", antiAlias: true })
  c.drawCircle(16, 16, 6, { color: "white", antiAlias: true })
})
const canvas = new Surface(160, 96).getCanvas()
canvas.drawPicture(badge)
canvas.drawPicture(badge, Matrix.translate(48, 0).concat(Matrix.scale(3)))
```

## Shading and compositing

`Shader.linearGradient`, `radialGradient` and `sweepGradient` accept an ordered color list, optional positions in [0, 1], tile mode and local matrix. Duplicate stops produce hard transitions. Tile modes are `clamp`, `repeat`, `mirror` and `decal`. A custom `Shader` samples local x and y and returns packed ARGB. Paint alpha modulates shader output. `ColorFilter.matrix()` accepts a row-major 4 × 5 matrix with normalized translations.

The renderer composites in premultiplied space and stores straight RGBA bytes. Import `blendModes` for all 29 supported names or call `blend(source, destination, mode)` to inspect a single pixel. Coverage mixes the composited result with the destination. The active-edge scan converter integrates horizontal spans at eight vertical samples per antialiased pixel. Curve subdivision adapts to the transform.

## Pixels and images

```ts
import { Image, Surface, rect } from "skia-typescript"

export function thumbnail(png: Uint8Array) {
  const source = Image.fromEncoded(png)
  const output = new Surface(160, 160)
  const canvas = output.getCanvas()
  const side = Math.min(source.width, source.height)
  const crop = rect((source.width - side) / 2, (source.height - side) / 2, side, side)
  canvas.clipRoundRect(rect(0, 0, 160, 160), 24, 24, "intersect", true)
  canvas.drawImageRect(source, crop, rect(0, 0, 160, 160), {}, "linear")
  return output.encodeToBytes()
}
```

Surfaces accept positive integer dimensions up to 67,108,864 pixels. Each base surface or active layer uses four bytes per pixel. Each clip mask uses one byte per pixel. `readPixels()` returns a copy in row-major RGBA order. `writePixels()` copies a rectangular buffer in device coordinates and clips to the target dimensions. `getPixel(x, y)` returns four bytes.

`Image.fromRGBA()` copies raw bytes. `Image.fromEncoded()` reads PNG. `encodeToBytes()` writes 8-bit RGBA PNG. Image sampling supports nearest and premultiplied bilinear filtering. `makeShader()` provides tiled image fills. `blur(sigmaX, sigmaY)` applies a separable Gaussian with transparent edges.

## Type

```ts
import { readFileSync } from "node:fs"
import { Typeface, Font, Surface } from "skia-typescript"

const face = Typeface.fromData(readFileSync("examples/space-grotesk-latin-700-normal.woff"))
const font = new Font(face, 36)
const surface = new Surface(320, 80)
const x = (surface.width - font.measureText("North Coast")) / 2
surface.getCanvas().drawText("North Coast", x, 52, font, { color: "navy", antiAlias: true })
```

Supply TTF, OTF or WOFF bytes. Text uses a baseline origin and OpenType glyph outlines. `measureText()` returns advance width, `getMetrics()` supplies ascent and descent, and `getPath()` converts a text run to drawable contours. Applications control line breaking and font choice.

### Shaped paragraphs

`drawShapedText()` accepts a text engine and its positioned runs. For example, with `text-layout-typescript` installed alongside Skia, a paragraph can use fallback fonts and visual bidirectional ordering.

```ts
import { TextLayout } from "text-layout-typescript"
import { Surface } from "skia-typescript"

const layout = new TextLayout([
  { id: "latin", data: latinFontBytes },
  { id: "arabic", data: arabicFontBytes },
])
const canvas = new Surface(420, 140).getCanvas()
const paragraph = layout.layout("Welcome مرحبا", { width: 380, fontSize: 32 })
for (const line of paragraph.lines) {
  canvas.drawShapedText(layout, line.runs, 20 + line.x, 10 + line.baseline, {
    color: "navy",
    antiAlias: true,
  })
}
```

Any engine implementing `TextOutliner<Run>` can supply the contours. Recording a picture captures those contours for replay at any scale.

## Static SVG

`renderSVG(source, options)` returns an image. Use `compileSVG(source)` to parse once and reuse the intrinsic dimensions and viewBox. Call `scene.render(options)` for pixels, `scene.toPicture(options)` for reusable vector commands or `scene.draw(canvas, options)` to draw inside the current transform and clip.

The static vocabulary includes nested viewports, groups, paths, lines, polylines, polygons, circles, ellipses, rectangles, text with styled spans and local `use` and `symbol` references. Provide `typeface` for text. The renderer handles viewBox alignment, meet and slice sizing, affine transforms, presentation attributes, inline styles, common embedded CSS selectors, group opacity, user-space and shape-relative clips, and linked linear and centered radial gradients. Lengths accept numbers, pixels, percentages and physical units. Supply self-contained artwork with local definitions. Clamped linear shaders expose read-only `linearGradientInfo` in drawing coordinates for vector backends.

## Reference checks

`npm run test:parity` runs the same drawing operations on this library and a CanvasKit raster surface. It reports mean and maximum absolute differences in premultiplied RGBA byte values. Integer geometry and nearest-neighbor samples use exact comparisons. Gradients, blends and antialiased geometry use per-scene thresholds in the checkout’s `scripts/parity.mjs`. Antialias coverage, curve approximation and rounding can produce different edge pixels. These fixtures describe the tested subset. The implementation targets software rendering, affine geometry, sRGB bytes, single text runs and PNG exchange.
