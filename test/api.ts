import {
  SkSurface,
  SkMatrix,
  SkPaint,
  SkPath,
  SkShader,
  SkFont,
  SkTypeface,
  SkImage,
  SkPathMeasure,
  SkPicture,
  SkPictureRecorder,
  type SkCanvas,
  type Color,
  type Point,
  type Rect,
  type PaintOptions,
  type RGBA,
  rect,
  renderSVG,
} from "skia-typescript"

export function draw(bytes: Uint8Array): RGBA {
  const s = SkSurface.makeRaster(20, 20)
  const c: SkCanvas = s.getCanvas()
  const start: Point = [0, 0],
    end: Point = [15, 15]
  const colors: Color[] = ["red", 0xffcc00ff, [0, 0, 255, 128]]
  const options: PaintOptions = { shader: SkShader.linearGradient(start, end, colors), antiAlias: true }
  const p = new SkPaint(options)
  const bounds: Rect = rect(1, 1, 18, 18)
  const path = new SkPath().addOval(bounds)
  const recorder = new SkPictureRecorder()
  recorder.beginRecording(bounds).drawPath(path, p)
  const picture: SkPicture = recorder.finishRecordingAsPicture()
  c.drawPicture(picture)
  const measure = new SkPathMeasure(path)
  c.concat(SkMatrix.rotate(45, 10, 10)).drawPath(measure.getSegment(0, 10) ?? path, p)
  const font = new SkFont(SkTypeface.fromData(bytes), 12)
  c.drawText("A", 1, 14, font, p)
  const image: SkImage = SkImage.fromEncoded(s.encodeToBytes())
  c.drawImage(renderSVG('<svg width="3" height="4"/>'), 0, 0)
  return image.getPixel(10, 10)
}
// @ts-expect-error Blend modes have a fixed vocabulary.
new SkPaint({ blendMode: "copy" })
// @ts-expect-error A point has two coordinates.
new SkPath().addPoly([[1, 2, 3]])
