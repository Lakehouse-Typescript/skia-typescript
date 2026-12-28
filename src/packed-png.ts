import { decode, type DecodedPng } from "fast-png"
import { unzlibSync, zlibSync } from "fflate"

const adam7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
]

function check(valid: unknown, what: string): asserts valid {
  if (!valid) throw new RangeError(`Invalid PNG ${what}`)
}

function paeth(left: number, up: number, corner: number) {
  const a = Math.abs(up - corner),
    b = Math.abs(left - corner),
    c = Math.abs(left + up - 2 * corner)
  return a <= b && a <= c ? left : b <= c ? up : corner
}

// Each pass has a separate filter history. Padding ends at the row boundary,
// even when a pass has only one sample in each byte.
function unpack(compressed: Uint8Array, width: number, height: number, depth: number, palette?: number[][]) {
  const passes = adam7
    .filter(([x, y]) => x < width && y < height)
    .map(([x, y, dx, dy]) => {
      const stride = Math.ceil((Math.ceil((width - x) / dx) * depth) / 8)
      return { x, y, dx, dy, stride }
    })
  const size = passes.reduce((n, p) => n + (p.stride + 1) * Math.ceil((height - p.y) / p.dy), 0)
  const rows = unzlibSync(compressed, { out: new Uint8Array(size + 1) })
  check(rows.length === size, "scanline count")
  const channels = palette?.[0].length ?? 1,
    data = new Uint8Array(width * height * channels),
    mask = (1 << depth) - 1,
    scale = 255 / mask
  let pos = 0
  for (const pass of passes) {
    const { dx, dy, stride } = pass
    for (let y = pass.y; y < height; y += dy) {
      const filter = rows[pos++]
      check(filter <= 4, "filter")
      if (filter)
        for (let i = pos; i < pos + stride; i++) {
          const left = i > pos ? rows[i - 1] : 0,
            up = y > pass.y ? rows[i - stride - 1] : 0
          const corner = i > pos && y > pass.y ? rows[i - stride - 2] : 0
          rows[i] +=
            filter === 1
              ? left
              : filter === 2
                ? up
                : filter === 3
                  ? (left + up) >> 1
                  : paeth(left, up, corner)
        }
      for (let x = pass.x, bit = 0; x < width; x += dx, bit += depth) {
        const sample = (rows[pos + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask
        const pixel = y * width + x
        if (palette) {
          check(sample < palette.length, "palette index")
          data.set(palette[sample], pixel * channels)
        } else data[pixel] = sample * scale
      }
      pos += stride
    }
  }
  return { data, channels }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

function crc32(bytes: Uint8Array, start: number, end: number) {
  let crc = -1
  for (let i = start; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255]
  return ~crc >>> 0
}

// The image always owns straight-alpha RGBA8. Write each scanline at its
// final offset and use the Sub predictor to expose horizontal color runs.
export function encodeRgba(width: number, height: number, data: Uint8ClampedArray) {
  const stride = width * 4
  const rows = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const start = y * stride,
      dst = start + y
    rows[dst] = 1
    for (let i = 0; i < 4; i++) rows[dst + 1 + i] = data[start + i]
    for (let i = 4; i < stride; i++) rows[dst + 1 + i] = data[start + i] - data[start + i - 4]
  }
  const compressed = zlibSync(rows, { level: 3 })
  const header = new Uint8Array(13),
    info = new DataView(header.buffer)
  info.setUint32(0, width)
  info.setUint32(4, height)
  header[8] = 8
  header[9] = 6
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  const png = new Uint8Array(signature.length + 3 * 12 + header.length + compressed.length)
  const view = new DataView(png.buffer)
  png.set(signature)
  let pos = signature.length
  function chunk(name: string, body: Uint8Array) {
    view.setUint32(pos, body.length)
    for (let j = 0; j < 4; j++) png[pos + 4 + j] = name.charCodeAt(j)
    png.set(body, pos + 8)
    const end = pos + 8 + body.length
    view.setUint32(end, crc32(png, pos + 4, end))
    pos = end + 4
  }
  chunk("IHDR", header)
  chunk("IDAT", compressed)
  chunk("IEND", new Uint8Array())
  return png
}

// Call after checking the signature and pixel limit. fast-png's Adam7
// decoder uses whole bytes per sample, so handle packed passes here.
export function decodeSamples(bytes: Uint8Array, view: DataView): DecodedPng {
  const depth = bytes[24],
    indexed = bytes[25] === 3
  if (bytes[28] !== 1 || depth >= 8) return decode(bytes, { checkCrc: true })
  check([1, 2, 4].includes(depth) && (indexed || bytes[25] === 0) && !bytes[26] && !bytes[27], "header")
  const width = view.getUint32(16),
    height = view.getUint32(20)
  let palette: number[][] | undefined, transparency: Uint16Array | undefined
  const blocks: Uint8Array[] = []
  let ended = false,
    dataEnded = false
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const length = view.getUint32(pos),
      end = pos + 8 + length
    check(end + 4 <= bytes.length, "chunk size")
    check(crc32(bytes, pos + 4, end) === view.getUint32(end), "CRC")
    const name = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8)),
      body = bytes.subarray(pos + 8, end)
    if (blocks.length && name !== "IDAT") dataEnded = true
    if (pos === 8) check(name === "IHDR" && length === 13, "header")
    else if (name === "PLTE") {
      check(
        indexed && !palette && !blocks.length && length && length % 3 === 0 && length <= 3 * (1 << depth),
        "palette",
      )
      palette = []
      for (let i = 0; i < length; i += 3) palette.push([body[i], body[i + 1], body[i + 2]])
    } else if (name === "tRNS") {
      check(!blocks.length && !transparency, "transparency")
      if (indexed) {
        check(palette && palette[0].length === 3 && length <= palette.length, "palette transparency")
        palette.forEach((entry, i) => entry.push(body[i] ?? 255))
      } else {
        check(length === 2 && view.getUint16(pos + 8) < 1 << depth, "grayscale transparency")
        transparency = Uint16Array.of((view.getUint16(pos + 8) * 255) / ((1 << depth) - 1))
      }
    } else if (name === "IDAT") {
      check(!dataEnded && blocks.length < 65536, "data chunks")
      blocks.push(body)
    } else if (name === "IEND") {
      check(!length, "end chunk")
      ended = true
      break
    } else check(bytes[pos + 4] & 32, "critical chunk")
    pos = end + 4
  }
  check(ended && blocks.length && (!indexed || palette), "stream")
  let compressed = blocks[0]
  if (blocks.length > 1) {
    compressed = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0))
    let offset = 0
    for (const block of blocks) {
      compressed.set(block, offset)
      offset += block.length
    }
  }
  const { data, channels } = unpack(compressed, width, height, depth, palette)
  return { width, height, channels, depth: 8, data, transparency, text: {} }
}
