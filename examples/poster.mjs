// Run `npm run demo` from the repository root.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { Font, Image, Path, Shader, Surface, Typeface, rect } from "skia-typescript"

const out = process.argv[2] ?? "build/north-coast.png"
const face = new Typeface(readFileSync(new URL("./space-grotesk-latin-700-normal.woff", import.meta.url)))
const surface = new Surface(1200, 720),
  c = surface.getCanvas()
const ink = "#0b3040",
  pine = "#0a4047",
  ivory = "#fff2cf",
  coral = "#e55238"
const fill = (color) =>
  color instanceof Shader ? { shader: color, antiAlias: true } : { color, antiAlias: true }
const gradient = (y1, y2, ...colors) => Shader.linearGradient([0, y1], [0, y2], colors)
const box = (x, y, w, h, color) => c.drawRect(rect(x, y, w, h), fill(color))
const shape = (d, color) => c.drawPath(Path.fromSVGString(d), fill(color))
const line = (x, y, x2, y2, width, color) =>
  c.drawLine(x, y, x2, y2, { color, strokeWidth: width, antiAlias: true, strokeCap: "round" })
let seed = 310
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}

c.clear("#fff4db")
c.save()
c.clipRect(rect(22, 22, 1156, 676))
box(0, 0, 1200, 435, gradient(20, 427, "#65c3c2", "#ffe8b9", "#ffaf78"))
c.drawCircle(418, 343, 141, fill(gradient(200, 438, "#ff7048", "#ff9a45", "#ffdc7b")))

// Long banks of coastal fog.
shape("M0 226 H82 Q121 184 172 218 Q207 213 226 233 H289 L326 240 H0 Z", "#fff1c8cd")
shape(
  "M650 168 L724 162 Q746 144 780 151 Q817 120 861 152 L890 168 Z M963 209 L1025 203 Q1037 182 1062 188 Q1088 144 1151 177 L1200 185 V210 Z",
  "#ffefc6c9",
)
shape(
  "M484 276 L523 270 H594 Q630 234 668 265 Q706 250 735 272 L836 278 Z M204 296 L294 292 H352 L370 296 Z",
  "#ffedbece",
)

// Successively darker ridges give the headlands depth.
shape("M0 291 L50 281 L93 303 L113 294 L175 325 L210 331 L253 364 L291 370 L329 390 L399 410 H0Z", "#b18373")
shape(
  "M1200 253 L1099 287 L1033 274 L972 296 L912 330 L871 321 L822 350 L777 344 L742 356 L675 383 L622 390 L571 409 H1200Z",
  "#ac8272",
)
shape(
  "M0 314 L67 323 L98 347 L139 353 L191 382 L238 389 L286 410 H0Z M1200 312 L1056 305 L992 345 L963 343 L885 366 L854 358 L815 369 L751 375 L699 400 L632 409 H1200Z",
  "#526f73",
)
box(0, 408, 1200, 310, gradient(408, 710, "#5ebbb1", "#208e98", "#125a71", "#103c51"))
line(246, 408, 671, 408, 2, ivory)
for (let i = 0; i < 360; i++) {
  const t = random(),
    y = 410 + 278 * t
  const x = random() * 1200
  line(x, y, x + 4 + random() * (16 + 55 * t), y, 0.7 + 2.6 * t, i % 3 === 0 ? "#bcf3d65c" : "#09506949")
}
for (let i = 0; i < 154; i++) {
  const t = random(),
    y = 410 + 228 * t * t
  const x = 418 + (random() - 0.5) * (122 + 65 * t)
  const w = (1.5 + random() * 50) * (1.25 - 0.7 * t)
  line(
    x - w / 2,
    y,
    x + w / 2,
    y,
    1 + 2 * random(),
    i % 4 === 0 ? "#fff3adb8" : t < 0.7 ? "#ffca6fb0" : "#ffcf776f",
  )
}

// Sea stacks and tide lines.
shape(
  "M0 354 L70 370 L91 405 L131 411 L160 435 H0Z M143 458 L160 450 L170 427 L182 411 L207 407 L222 419 L238 458Z M246 458 L259 451 L266 437 L280 456 Z",
  pine,
)
shape(
  "M182 411 L207 407 L222 419 L238 458 L217 452 L205 434 L201 418Z M266 437 L280 456 L270 453Z",
  "#267478",
)
line(127, 458, 291, 458, 3, "#f5e8b6")
line(160, 467, 219, 467, 2, "#91d4bf")
line(6, 435, 172, 435, 2, "#b9e8ce")
function fir(x, y, h, color) {
  const path = new Path().moveTo(x, y - h)
  for (let i = 1; i <= 6; i++) {
    const w = h * (0.03 + 0.021 * i) * (0.85 + random() * 0.35),
      z = y - h + h * i * 0.15
    path.lineTo(x + w, z).lineTo(x + w * 0.43, z - h * 0.026)
  }
  path.lineTo(x + h * 0.023, y).lineTo(x - h * 0.023, y)
  for (let i = 6; i > 0; i--) {
    const w = h * (0.03 + 0.021 * i) * (0.85 + random() * 0.35),
      z = y - h + h * i * 0.15
    path.lineTo(x - w * 0.43, z - h * 0.026).lineTo(x - w, z)
  }
  c.drawPath(path.close(), fill(color))
}
for (let i = 0; i < 46; i++) {
  const x = 968 + random() * 226
  fir(x, 362 - (x - 970) * 0.21, 45 + random() * 80, "#226463")
}
for (let i = 0; i < 28; i++) {
  const x = 1040 + random() * 163
  fir(x, 355 - (x - 1040) * 0.14, 60 + random() * 155, ink)
}

// Keeper's house.
box(936, 316, 84, 45, ivory)
box(988, 316, 32, 45, "#d48a56")
box(995, 287, 9, 24, ink)
shape("M922 319 L947 293 H1000 L1028 319Z", coral)
shape("M982 319 L1000 293 L1028 319Z", "#9b3731")
for (const x of [951, 968, 1000]) box(x, 331, 8, 12, ink)

// Tapered tower. The same outline clips both stripes and the shadow.
const tower = Path.fromSVGString("M877 192 H926 L950 370 H849Z")
c.drawPath(tower, fill(ivory))
c.withSave(() => {
  c.clipPath(tower, "intersect", true)
  box(842, 232, 120, 39, coral)
  box(842, 310, 120, 40, coral)
  shape("M913 186 L930 186 L954 372 H909 Q927 282 913 186 Z", "#52252e54")
  shape("M872 190 L945 196 L881 221Z", "#633a333f")
})
for (const [x, y] of [
  [892, 211],
  [885, 281],
  [915, 252],
]) {
  c.drawRoundRect(rect(x, y, 8, 16), 4, 4, fill(ink))
}
box(883, 329, 15, 36, ink)
shape("M864 182 H939 L925 201 H878 Z", ink)
box(880, 137, 42, 46, ink)
box(884, 143, 34, 34, "#ffb14d")
box(884, 143, 10, 34, "#ffdd84")
c.drawCircle(900, 159, 8, fill("#fff6b3"))
for (const x of [894, 908]) line(x, 142, x, 175, 2, ink)
shape("M870 140 Q875 125 901 117 Q922 124 932 140Z", coral)
shape("M901 117 Q922 124 932 140 H913Z", "#963b30")
line(901, 104, 901, 119, 3, ink)
c.drawCircle(901, 105, 3.8, fill(ink))
line(872, 140, 930, 140, 4, ink)
line(862, 182, 941, 182, 5, ink)
line(862, 164, 941, 164, 2.5, ink)
for (let x = 863; x <= 942; x += 11) line(x, 164, x, 182, 1.7, ink)
shape(
  "M884 149 L548 103 L548 206 L884 172Z",
  Shader.linearGradient([550, 158], [885, 158], ["#fff5ae00", "#fff6b5b0"]),
)

// Forest and the angular face of the near cliff.
for (let i = 0; i < 21; i++) {
  const x = 743 + random() * 108
  fir(x, 402 - (x - 743) * 0.28, 25 + random() * 56, pine)
}
shape(
  "M1200 284 L1102 312 L1071 348 L960 350 L930 363 L847 362 L822 368 L783 391 L740 393 L709 417 L672 427 L677 458 L648 469 L633 499 L575 516 H1200Z",
  ink,
)
shape(
  "M575 516 L633 499 L648 469 L677 458 L672 427 L709 417 L740 393 L783 391 L747 432 L723 441 L713 483 L686 486 L675 516Z",
  "#387979",
)
shape("M672 427 L709 417 L740 393 L783 391 L770 408 L718 423 L689 454Z", "#76ac89")
shape(
  "M718 516 L745 489 L757 441 L820 399 L833 379 L884 371 L830 420 L778 449 L774 503Z M866 516 L898 467 L1010 419 L1048 427 L974 477 L919 485 L910 516Z",
  "#18515a",
)
shape(
  "M786 388 L823 365 L842 360 L936 356 L974 345 L1064 345 L1113 312 L1200 288 V353 L1082 385 L1025 376 L911 387 L852 375Z",
  "#246254",
)
shape("M730 402 L787 386 L844 357 L929 357 L975 345 H1067 L995 359 L905 371 L852 366 L802 392Z", "#c39a4c")
shape(
  "M531 519 L620 509 L712 520 L766 517 L838 523 L703 525 L645 521Z M642 540 L699 538 L750 541 L684 544Z",
  "#c9edcf",
)

// A small sloop sets the scale of the inlet.
shape("M540 476 H595 L585 485 H550Z", ink)
shape("M566 473 L566 417 L541 473Z M571 430 L571 473 H591Z", ivory)
line(568, 416, 568, 476, 1.6, ink)
shape("M568 417 L555 420 L568 424Z", coral)
line(533, 486, 604, 486, 1.5, "#ffefc3")

// Foreground rocks, spruces and distant gulls.
shape(
  "M0 511 L57 521 L100 558 L177 575 L205 608 L278 621 L319 656 L385 665 L405 700 H0Z M624 710 L749 661 L779 625 L855 614 L924 556 L1002 547 L1056 484 L1135 423 L1200 416 V720Z",
  "#082d3c",
)
shape(
  "M0 533 L79 545 L117 570 L179 577 L205 608 L151 592 L108 586Z M782 626 L855 614 L924 556 L1002 547 L970 570 L901 599 L863 633Z",
  "#22595b",
)
for (const [x, y, h] of [
  [23, 618, 211],
  [97, 628, 138],
  [141, 645, 88],
  [1083, 612, 207],
  [1020, 602, 134],
  [1149, 603, 270],
  [952, 629, 112],
  [1184, 648, 224],
])
  fir(x, y, h, "#082d3c")
for (const [x, y, k] of [
  [553, 158, 0.86],
  [623, 208, 0.58],
  [676, 185, 0.42],
  [489, 179, 0.37],
  [603, 241, 0.35],
]) {
  c.withSave(() => {
    c.translate(x, y).scale(k)
    shape("M-32 -6 Q-12 -8 0 4 Q9 -10 32 -14 Q11 -6 1 11 Q-12 -1 -32 -6Z", ink)
  })
}
c.drawText("North Coast", 75, 135, new Font(face, 82), fill(ink))
let cursor = 80
const small = new Font(face, 17)
for (const ch of "PACIFIC NORTHWEST") {
  c.drawText(ch, cursor, 171, small, fill(ink))
  cursor += small.measureText(ch) + 4.4
}

// A tile of translucent ink gives the print a subtle grain.
const tile = new Uint8Array(128 * 128 * 4)
for (let i = 0; i < tile.length; i += 4) {
  tile[i] = tile[i + 1] = tile[i + 2] = random() > 0.5 ? 255 : 0
  tile[i + 3] = Math.floor(random() * 13)
}
c.drawPaint({ shader: Image.fromRGBA(128, 128, tile).makeShader("repeat") })
c.restore()
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, surface.encodeToBytes())
console.log(`Wrote ${out} (${surface.width} × ${surface.height})`)
