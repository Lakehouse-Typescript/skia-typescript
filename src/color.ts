import names from "color-name"
import { clamp, finite } from "./geometry.js"

export type RGBA = readonly [red: number, green: number, blue: number, alpha: number]
/** An unsigned 0xAARRGGBB integer, a CSS color or RGB(A) bytes. */
export type Color = number | string | readonly [number, number, number] | RGBA
const byte = (n: number) => clamp(Math.round(n), 0, 255)
export function argb(alpha: number, red: number, green: number, blue: number) {
  finite(alpha, red, green, blue)
  return ((byte(alpha) << 24) | (byte(red) << 16) | (byte(green) << 8) | byte(blue)) >>> 0
}
export function rgba(red: number, green: number, blue: number, alpha = 255) {
  return argb(alpha, red, green, blue)
}
export function unpack(color: number): RGBA {
  return [(color >>> 16) & 255, (color >>> 8) & 255, color & 255, color >>> 24]
}

export function parseColor(input: Color): number {
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < -0x80000000 || input > 0xffffffff)
      throw new RangeError("Expected a 32-bit ARGB color")
    return input >>> 0
  }
  if (typeof input !== "string") return rgba(input[0], input[1], input[2], input[3])
  const s = input.trim().toLowerCase()
  if (s === "transparent") return 0
  if (Object.hasOwn(names, s)) return rgba(...names[s as keyof typeof names])
  if (/^#([a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/.test(s)) {
    const hex = s.length <= 5 ? s.slice(1).replace(/./g, "$&$&") : s.slice(1)
    return parseInt((hex.slice(6) || "ff") + hex.slice(0, 6), 16)
  }
  const rgb = s.match(/^rgba?\((.+)\)$/)
  if (rgb) {
    const parts = rgb[1].trim().split(/\s*[,/]\s*|\s+/)
    if ((parts.length === 3 || parts.length === 4) && parts.every((v) => /^[-+]?(?:\d*\.)?\d+%?$/.test(v))) {
      const values = parts.map((v, i) =>
        v.endsWith("%") ? (parseFloat(v) * 255) / 100 : Number(v) * (i === 3 ? 255 : 1),
      )
      return rgba(values[0], values[1], values[2], values[3])
    }
  }
  throw new TypeError(`Invalid color "${input}"`)
}
export function withAlpha(c: number, a: number) {
  return ((c & 0xffffff) | (byte(a) << 24)) >>> 0
}
export const blendModes = [
  "clear",
  "src",
  "dst",
  "srcOver",
  "dstOver",
  "srcIn",
  "dstIn",
  "srcOut",
  "dstOut",
  "srcATop",
  "dstATop",
  "xor",
  "plus",
  "modulate",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "colorDodge",
  "colorBurn",
  "hardLight",
  "softLight",
  "difference",
  "exclusion",
  "multiply",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const
export type BlendMode = (typeof blendModes)[number]

type Triple = [number, number, number]
function lum(c: Triple) {
  return 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
}
function sat(c: Triple) {
  return Math.max(...c) - Math.min(...c)
}
function setSat(c: Triple, s: number): Triple {
  const m = Math.min(...c),
    d = sat(c)
  return d === 0 ? [0, 0, 0] : (c.map((v) => ((v - m) * s) / d) as Triple)
}
function setLum(c: Triple, l: number): Triple {
  const delta = l - lum(c)
  const v = c.map((x) => x + delta) as Triple
  const lo = Math.min(...v),
    hi = Math.max(...v)
  if (lo < 0) return v.map((x) => l + ((x - l) * l) / (l - lo)) as Triple
  if (hi > 1) return v.map((x) => l + ((x - l) * (1 - l)) / (hi - l)) as Triple
  return v
}
function channel(s: number, d: number, mode: BlendMode) {
  switch (mode) {
    case "screen":
      return s + d - s * d
    case "overlay":
      return d <= 0.5 ? 2 * s * d : 1 - 2 * (1 - s) * (1 - d)
    case "darken":
      return Math.min(s, d)
    case "lighten":
      return Math.max(s, d)
    case "colorDodge":
      return d === 0 ? 0 : s === 1 ? 1 : Math.min(1, d / (1 - s))
    case "colorBurn":
      return d === 1 ? 1 : s === 0 ? 0 : 1 - Math.min(1, (1 - d) / s)
    case "hardLight":
      return s <= 0.5 ? 2 * s * d : 1 - 2 * (1 - s) * (1 - d)
    case "softLight": {
      const g = d <= 0.25 ? ((16 * d - 12) * d + 4) * d : Math.sqrt(d)
      return s <= 0.5 ? d - (1 - 2 * s) * d * (1 - d) : d + (2 * s - 1) * (g - d)
    }
    case "difference":
      return Math.abs(d - s)
    case "exclusion":
      return d + s - 2 * d * s
    case "multiply":
      return s * d
    default:
      throw new TypeError(`Unknown blend mode ${mode}`)
  }
}

function artistic(s: Triple, d: Triple, mode: BlendMode): Triple {
  switch (mode) {
    case "hue":
      return setLum(setSat(s, sat(d)), lum(d))
    case "saturation":
      return setLum(setSat(d, sat(s)), lum(d))
    case "color":
      return setLum(s, lum(d))
    case "luminosity":
      return setLum(d, lum(s))
    default:
      return [channel(s[0], d[0], mode), channel(s[1], d[1], mode), channel(s[2], d[2], mode)]
  }
}

/** Composite in premultiplied space, then apply coverage to the result. */
export function composite(
  data: Uint8ClampedArray,
  i: number,
  color: number,
  mode: BlendMode,
  coverage: number,
) {
  if (coverage <= 0 || mode === "dst") return
  const sa = (color >>> 24) / 255,
    da = data[i + 3] / 255
  const r = (color >>> 16) & 255,
    g = (color >>> 8) & 255,
    b = color & 255
  if (mode === "srcOver" && sa === 0) return
  if (coverage === 1 && (mode === "src" || (mode === "srcOver" && sa === 1))) {
    data[i] = sa ? r : 0
    data[i + 1] = sa ? g : 0
    data[i + 2] = sa ? b : 0
    data[i + 3] = color >>> 24
    return
  }
  let fs = 1,
    fd = 1,
    extra: Triple | undefined
  switch (mode) {
    case "clear":
      fs = fd = 0
      break
    case "src":
      fd = 0
      break
    case "srcOver":
      fd = 1 - sa
      break
    case "dstOver":
      fs = 1 - da
      break
    case "srcIn":
      fs = da
      fd = 0
      break
    case "dstIn":
      fs = 0
      fd = sa
      break
    case "srcOut":
      fs = 1 - da
      fd = 0
      break
    case "dstOut":
      fs = 0
      fd = 1 - sa
      break
    case "srcATop":
      fs = da
      fd = 1 - sa
      break
    case "dstATop":
      fs = 1 - da
      fd = sa
      break
    case "xor":
      fs = 1 - da
      fd = 1 - sa
      break
    case "modulate":
    case "plus":
      break
    default:
      fs = 1 - da
      fd = 1 - sa
      extra = artistic(
        [r / 255, g / 255, b / 255],
        [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255],
        mode,
      )
  }
  const a = mode === "modulate" ? sa * da : Math.min(1, fs * sa + fd * da + (extra ? sa * da : 0))
  const alpha = a * coverage + da * (1 - coverage)
  data[i + 3] = Math.round(alpha * 255)
  if (!data[i + 3]) {
    data[i] = data[i + 1] = data[i + 2] = 0
    return
  }
  for (let j = 0; j < 3; j++) {
    const src = j === 0 ? r : j === 1 ? g : b
    const dst = data[i + j]
    const mixed =
      mode === "modulate"
        ? (src * dst * sa * da) / 255
        : Math.min(255, src * sa * fs + dst * da * fd + (extra ? 255 * extra[j] * sa * da : 0))
    data[i + j] = Math.round((coverage * mixed + (1 - coverage) * dst * da) / alpha)
  }
}

export function blend(source: Color, destination: Color, mode: BlendMode = "srcOver"): RGBA {
  const out = new Uint8ClampedArray(unpack(parseColor(destination)))
  composite(out, 0, parseColor(source), mode, 1)
  return [out[0], out[1], out[2], out[3]]
}
