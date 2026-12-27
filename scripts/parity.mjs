import { ok } from "node:assert/strict"
import init from "canvaskit-wasm"
import {
  makeSurface,
  Path,
  rect,
  Paint,
  PictureRecorder,
  Shader,
  Image,
  blendModes,
  parseColor,
  unpack,
} from "skia-typescript"

const sk = await init()
const width = 96,
  height = 72
const info = {
  width,
  height,
  colorType: sk.ColorType.RGBA_8888,
  alphaType: sk.AlphaType.Unpremul,
  colorSpace: sk.ColorSpace.SRGB,
}
const color = (c) => {
  const [r, g, b, a] = unpack(parseColor(c))
  return sk.Color(r, g, b, a / 255)
}
const upper = (s) => s[0].toUpperCase() + s.slice(1)
const failures = []
let count = 0
function compare(name, draw, meanLimit = 0, maxLimit = 0) {
  const surface = makeSurface(width, height),
    reference = sk.MakeSurface(width, height)
  const c = surface.getCanvas(),
    r = reference.getCanvas()
  const resources = []
  function keep(object) {
    resources.push(object)
    return object
  }
  const paint = (opts = {}) => {
    const p = new Paint(opts),
      q = keep(new sk.Paint())
    q.setColor(color(p.color))
    q.setAntiAlias(p.antiAlias)
    q.setStyle(sk.PaintStyle[upper(p.style)])
    q.setStrokeWidth(p.strokeWidth)
    q.setStrokeJoin(sk.StrokeJoin[upper(p.strokeJoin)])
    q.setStrokeCap(sk.StrokeCap[upper(p.strokeCap)])
    q.setBlendMode(sk.BlendMode[upper(p.blendMode)])
    if (p.dash) q.setPathEffect(keep(sk.PathEffect.MakeDash(p.dash.intervals, p.dash.phase)))
    return [p, q]
  }
  try {
    draw(c, r, paint, keep)
    const a = surface.readPixels(),
      b = r.readPixels(0, 0, info)
    ok(b && b.length === a.length)
    let sum = 0,
      max = 0,
      at
    for (let i = 0; i < a.length; i += 4) {
      for (let j = 0; j < 4; j++) {
        const av = j === 3 ? a[i + 3] : Math.round((a[i + j] * a[i + 3]) / 255)
        const bv = j === 3 ? b[i + 3] : Math.round((b[i + j] * b[i + 3]) / 255)
        const diff = Math.abs(av - bv)
        sum += diff
        if (diff > max) {
          max = diff
          at = [(i / 4) % width, Math.floor(i / 4 / width), a.slice(i, i + 4), b.slice(i, i + 4)]
        }
      }
    }
    const mean = sum / a.length
    console.log(`${name.padEnd(25)} mean ${mean.toFixed(3)}   max ${max}`)
    if (mean > meanLimit || max > maxLimit) failures.push({ name, mean, max, at })
    count++
  } finally {
    for (const res of resources.reverse()) res.delete()
    reference.delete()
  }
}

compare("fill, matrix and clip", (c, r, paint) => {
  const [p, q] = paint({ color: "#319a57" })
  c.clear("white")
  r.clear(sk.WHITE)
  c.save()
  r.save()
  c.translate(6, 5)
    .clipRect(rect(8, 2, 57, 62))
    .scale(2, 3)
  r.translate(6, 5)
  r.clipRect(sk.XYWHRect(8, 2, 57, 62), sk.ClipOp.Intersect, false)
  r.scale(2, 3)
  c.drawRect(rect(-4, 7, 29, 31), p).restore()
  r.drawRect(sk.XYWHRect(-4, 7, 29, 31), q)
  r.restore()
  c.drawRect(rect(60, 3, 27, 15), p)
  r.drawRect(sk.XYWHRect(60, 3, 27, 15), q)
})
compare("picture replay", (c, r, paint, keep) => {
  const recorder = new PictureRecorder(),
    refRecorder = keep(new sk.PictureRecorder())
  const recorded = recorder.beginRecording(rect(0, 0, 20, 20))
  const ref = refRecorder.beginRecording(sk.XYWHRect(0, 0, 20, 20))
  const [p, q] = paint({ color: "#1e4561" })
  recorded.save()
  ref.save()
  recorded
    .translate(1, 2)
    .clipRect(rect(4, 2, 12, 13))
    .drawRect(rect(0, 0, 18, 18), p)
  ref.translate(1, 2)
  ref.clipRect(sk.XYWHRect(4, 2, 12, 13), sk.ClipOp.Intersect, false)
  ref.drawRect(sk.XYWHRect(0, 0, 18, 18), q)
  recorded.restore()
  ref.restore()
  const picture = recorder.finishRecordingAsPicture(),
    refPicture = keep(refRecorder.finishRecordingAsPicture())
  for (const [x, y, s] of [
    [0, 0, 1],
    [24, 18, 2],
    [62, 2, 1],
  ]) {
    c.save()
    r.save()
    c.translate(x, y).scale(s).drawPicture(picture).restore()
    r.translate(x, y)
    r.scale(s, s)
    r.drawPicture(refPicture)
    r.restore()
  }
})
compare("binary edge rounding", (c, r, paint) => {
  const [p, q] = paint({ color: "navy" })
  for (const v of [0, 1, 5, 10, 21.5, 36.25]) {
    c.drawLine(0, v, 47, v, p)
    r.drawLine(0, v, 47, v, q)
    c.drawPoint(60 + v, v, p)
    r.drawPoints(sk.PointMode.Points, [60 + v, v], q)
  }
  c.drawRect(rect(2.5, 45.5, 42, 14), p)
  r.drawRect(sk.XYWHRect(2.5, 45.5, 42, 14), q)
})
compare(
  "layer opacity",
  (c, r, paint) => {
    const [p, q] = paint({ alpha: 128 }),
      [a, b] = paint({ color: "red" })
    c.saveLayer(p)
    r.saveLayer(q)
    for (const x of [12, 34]) {
      c.drawRect(rect(x, 6, 37, 42), a)
      r.drawRect(sk.XYWHRect(x, 6, 37, 42), b)
    }
    c.restore()
    r.restore()
  },
  0.25,
  1,
)
compare(
  "all 29 blend modes",
  (c, r, paint) => {
    const pairs = [
      ["#1b65b6", "#fd8053"],
      ["#ab495699", "#7fb4c8cc"],
      ["#82ac465e", "#9467b258"],
      ["#001eff", "#ff9500"],
      ["#00000000", "#efc36892"],
      ["#80695c9a", "#00000000"],
    ]
    for (const [i, mode] of blendModes.entries()) {
      for (const [j, [src, dst]] of pairs.entries()) {
        const x = i * 3,
          y = j * 12
        for (const [value, blendMode] of [
          [dst, "src"],
          [src, mode],
        ]) {
          const [p, q] = paint({ color: value, blendMode })
          c.drawRect(rect(x, y, 3, 12), p)
          r.drawRect(sk.XYWHRect(x, y, 3, 12), q)
        }
      }
    }
  },
  0.6,
  4,
)
for (const kind of ["linear", "radial", "sweep"]) {
  compare(
    kind + " gradient",
    (c, r, paint, keep) => {
      const [p, q] = paint()
      const colors = ["#ff9830", "#745dce", "#1d36a2"],
        stops = [0, 0.4, 1],
        args = [colors.map(color), stops, sk.TileMode.Mirror]
      const opts = { positions: stops, tileMode: "mirror" }
      if (kind === "linear") {
        p.setShader(Shader.linearGradient([8, 6], [72, 52], colors, opts))
        q.setShader(keep(sk.Shader.MakeLinearGradient([8, 6], [72, 52], ...args)))
      } else if (kind === "radial") {
        p.setShader(Shader.radialGradient([42, 39], 26, colors, opts))
        q.setShader(keep(sk.Shader.MakeRadialGradient([42, 39], 26, ...args)))
      } else {
        p.setShader(Shader.sweepGradient([43, 33], colors, opts))
        q.setShader(keep(sk.Shader.MakeSweepGradient(43, 33, ...args)))
      }
      c.drawPaint(p)
      r.drawPaint(q)
    },
    0.25,
    2,
  )
}
compare("nearest image", (c, r, paint, keep) => {
  const data = Uint8Array.of(30, 4, 68, 255, 37, 198, 75, 255, 92, 246, 30, 255, 29, 34, 1, 255)
  const [p, q] = paint()
  const img = Image.fromRGBA(2, 2, data)
  const reference = keep(sk.MakeImage({ ...info, width: 2, height: 2 }, data, 8))
  c.drawImageRect(img, rect(0, 0, 2, 2), rect(5, 10, 80, 56), p)
  r.drawImageRectOptions(
    reference,
    sk.XYWHRect(0, 0, 2, 2),
    sk.XYWHRect(5, 10, 80, 56),
    sk.FilterMode.Nearest,
    sk.MipmapMode.None,
    q,
  )
})
compare(
  "antialiased primitives",
  (c, r, paint) => {
    const [p, q] = paint({ antiAlias: true, color: "#ff914e" })
    c.drawCircle(24.3, 24, 19.5, p)
    r.drawCircle(24.3, 24, 19.5, q)
    c.drawOval(rect(53, 25.5, 31, 41), p)
    r.drawOval(sk.XYWHRect(53, 25.5, 31, 41), q)
    c.drawRoundRect(rect(5, 49, 39, 17), 6, 4, p)
    r.drawRRect(sk.RRectXY(sk.XYWHRect(5, 49, 39, 17), 6, 4), q)
  },
  1.2,
  100,
)
for (const name of ["winding", "evenOdd", "stroke", "round", "dash"]) {
  compare(
    "path " + name,
    (c, r, paint, keep) => {
      const svg = "M 5 35 C 22 -2 43 51 51 14 Q 77 4 88 42 L 30 61 Z M 26 35 L 41 42 L 32 50 Z"
      const path = Path.fromSVGString(svg),
        ref = keep(sk.Path.MakeFromSVGString(svg))
      const stroke = ["stroke", "round", "dash"].includes(name)
      const [p, q] = paint({
        antiAlias: true,
        color: "#e68c36",
        style: stroke ? "stroke" : "fill",
        strokeWidth: 4,
        strokeJoin: name === "round" ? "round" : "miter",
        dash: name === "dash" ? { intervals: [9, 5], phase: 2 } : null,
      })
      if (!stroke) {
        path.setFillType(name)
        ref.setFillType(sk.FillType[upper(name)])
      }
      c.rotate(-8, 48, 36)
      r.rotate(-8, 48, 36)
      c.drawPath(path, p)
      r.drawPath(ref, q)
    },
    1.45,
    130,
  )
}
if (failures.length) console.error(failures)
ok(!failures.length, `${failures.length} out-of-tolerance comparisons`)
console.log(`Passed ${count} CanvasKit comparisons at ${width}×${height} in premultiplied RGBA.`)
