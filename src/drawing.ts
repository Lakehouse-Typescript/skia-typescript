import type { BlendMode, Color } from "./color.js"
import { empty, ltrb, Matrix, rect, type Point, type Rect } from "./geometry.js"
import type { Font } from "./font.js"
import type { Image, Sampling } from "./image.js"
import { Paint, type PaintOptions } from "./paint.js"
import { Path } from "./path.js"
import type { Picture } from "./picture.js"

export type ClipOp = "intersect" | "difference"
export type PaintInput = Paint | PaintOptions

/** A shaping engine that can append its positioned glyph outlines to a path. */
export interface TextOutliner<Run> {
  tracePath(runs: readonly Run[], sink: Path, x: number, baseline: number): void
}

/** Shared drawing operations for pixel surfaces and vector recordings. */
export abstract class DrawingContext {
  abstract save(): number
  abstract saveLayer(paint?: PaintInput): number
  abstract restore(): this
  abstract getSaveCount(): number
  abstract setMatrix(matrix: Matrix): this
  abstract getTotalMatrix(): Matrix
  abstract clipPath(path: Path, op?: ClipOp, antiAlias?: boolean): this
  abstract drawColor(color: Color, mode?: BlendMode): this
  abstract drawPaint(paint: PaintInput): this
  abstract drawPath(path: Path, paint: PaintInput): this

  saveLayerAlpha(alpha: number) {
    return this.saveLayer({ alpha })
  }
  restoreToCount(count: number) {
    if (!Number.isInteger(count)) throw new RangeError("Expected an integer save count")
    while (this.getSaveCount() > Math.max(1, count)) this.restore()
    return this
  }
  withSave<T>(draw: (canvas: this) => T): T {
    const count = this.save()
    try {
      return draw(this)
    } finally {
      this.restoreToCount(count)
    }
  }
  resetMatrix() {
    return this.setMatrix(Matrix.identity)
  }
  concat(matrix: Matrix) {
    return this.setMatrix(this.getTotalMatrix().concat(matrix))
  }
  translate(dx: number, dy: number) {
    return this.concat(Matrix.translate(dx, dy))
  }
  scale(sx: number, sy = sx) {
    return this.concat(Matrix.scale(sx, sy))
  }
  rotate(degrees: number, px = 0, py = 0) {
    return this.concat(Matrix.rotate(degrees, px, py))
  }
  skew(sx: number, sy: number) {
    return this.concat(Matrix.skew(sx, sy))
  }
  clipRect(r: Rect, op: ClipOp = "intersect", antiAlias = false) {
    return this.clipPath(empty(r) ? new Path() : new Path().addRect(r), op, antiAlias)
  }
  clipRoundRect(r: Rect, rx: number, ry = rx, op: ClipOp = "intersect", antiAlias = false) {
    return this.clipPath(new Path().addRoundRect(r, rx, ry), op, antiAlias)
  }
  clear(color: Color = 0) {
    return this.drawColor(color, "src")
  }
  drawRect(r: Rect, paint: PaintInput) {
    return this.drawPath(new Path().addRect(r), paint)
  }
  drawRoundRect(r: Rect, rx: number, ry: number, paint: PaintInput) {
    return this.drawPath(new Path().addRoundRect(r, rx, ry), paint)
  }
  drawOval(r: Rect, paint: PaintInput) {
    return this.drawPath(new Path().addOval(r), paint)
  }
  drawCircle(cx: number, cy: number, radius: number, paint: PaintInput) {
    return this.drawPath(new Path().addCircle(cx, cy, radius), paint)
  }
  drawArc(r: Rect, startAngle: number, sweepAngle: number, useCenter: boolean, paint: PaintInput) {
    if (sweepAngle === 0 || empty(r)) return this
    if (Math.abs(sweepAngle) >= 360) return this.drawOval(r, paint)
    const path = new Path()
    if (useCenter) path.moveTo((r.left + r.right) / 2, (r.top + r.bottom) / 2)
    path.arcTo(r, startAngle, sweepAngle)
    if (useCenter) path.close()
    return this.drawPath(path, paint)
  }
  drawLine(x1: number, y1: number, x2: number, y2: number, paint: PaintInput) {
    return this.drawPath(new Path().moveTo(x1, y1).lineTo(x2, y2), new Paint(paint).setStyle("stroke"))
  }
  drawPoint(x: number, y: number, paint: PaintInput) {
    const p = new Paint(paint)
    if (p.strokeCap !== "round") p.setStrokeCap("square")
    return this.drawLine(x, y, x, y, p)
  }
  drawPoints(mode: "points" | "lines" | "polygon", points: readonly Point[], paint: PaintInput) {
    if (mode === "points") for (const p of points) this.drawPoint(...p, paint)
    else
      for (let i = 1; i < points.length; i += mode === "lines" ? 2 : 1)
        this.drawLine(...points[i - 1], ...points[i], paint)
    return this
  }
  drawText(text: string, x: number, y: number, font: Font, paint: PaintInput) {
    return this.drawPath(font.getPath(text, x, y), paint)
  }
  drawShapedText<Run>(
    layout: TextOutliner<Run>,
    runs: readonly Run[],
    x: number,
    baseline: number,
    paint: PaintInput,
  ) {
    const path = new Path()
    layout.tracePath(runs, path, x, baseline)
    return this.drawPath(path, paint)
  }
  drawImage(image: Image, x: number, y: number, paint: PaintInput = {}, sampling: Sampling = "nearest") {
    return this.drawImageRect(
      image,
      rect(0, 0, image.width, image.height),
      rect(x, y, image.width, image.height),
      paint,
      sampling,
    )
  }
  drawImageRect(image: Image, src: Rect, dst: Rect, paint: PaintInput = {}, sampling: Sampling = "nearest") {
    if (empty(src) || empty(dst)) return this
    const subset = ltrb(
      Math.max(0, src.left),
      Math.max(0, src.top),
      Math.min(image.width, src.right),
      Math.min(image.height, src.bottom),
    )
    if (empty(subset)) return this
    const sx = (dst.right - dst.left) / (src.right - src.left),
      sy = (dst.bottom - dst.top) / (src.bottom - src.top)
    const m = new Matrix(sx, 0, 0, sy, dst.left - sx * src.left, dst.top - sy * src.top)
    const shader = image.makeShader("clamp", "clamp", sampling, subset).withLocalMatrix(m)
    return this.drawRect(m.mapRect(subset), new Paint(paint).setStyle("fill").setShader(shader))
  }
  drawPicture(picture: Picture, matrix = Matrix.identity, paint?: PaintInput) {
    return this.withSave(() => {
      this.concat(matrix)
      if (paint) this.saveLayer(paint)
      picture.playback(this)
      return this
    })
  }
}
