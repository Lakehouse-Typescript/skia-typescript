import test from "node:test"
import { deepEqual, equal, throws } from "node:assert/strict"
import { Canvas, Image, Matrix, Paint, Path, Picture, PictureRecorder, rect } from "skia-typescript"

test("replay snapshots paths, paints, clips and matrices and retains vector resolution", () => {
  const circle = new Path().addCircle(5, 5, 4)
  const clip = new Path().addRect(rect(0, 0, 6, 10))
  const p = new Paint({ antiAlias: true, color: "red" })
  const picture = Picture.record(rect(0, 0, 10, 10), (c) => {
    c.clipPath(clip).drawPath(circle, p)
    c.translate(2, 0).drawRect(rect(1, 0, 1, 1), { color: "blue" })
    c.resetMatrix().drawRect(rect(0, 0, 1, 1), { color: "green" })
  })
  p.setColor("yellow")
  circle.reset()
  clip.reset()
  const a = new Canvas(52, 50),
    b = new Canvas(52, 50)
  a.translate(10, 6).drawPicture(picture, Matrix.scale(4))
  b.translate(10, 6)
    .scale(4)
    .clipRect(rect(0, 0, 6, 10))
  b.drawCircle(5, 5, 4, { antiAlias: true, color: "red" }).drawRect(rect(3, 0, 1, 1), { color: "blue" })
  b.drawRect(rect(0, 0, 1, 1), { color: "green" })
  deepEqual(a.readPixels(), b.readPixels())
  deepEqual(a.getTotalMatrix(), Matrix.translate(10, 6))
  equal(a.getSaveCount(), 1)
  a.drawRect(rect(9, 0, 4, 4), { color: "navy" })
  deepEqual(a.getPixel(20, 7), [0, 0, 128, 255])
})

test("nested pictures compose with the current transform and restore unfinished layers", () => {
  const dot = Image.fromRGBA(1, 1, Uint8Array.of(255, 0, 0, 255))
  const pic = Picture.record(rect(0, 0, 4, 4), (c) => {
    c.saveLayerAlpha(128)
    c.translate(1, 1).drawImage(dot, 0, 0)
    c.resetMatrix().drawRect(rect(0, 0, 1, 1), { color: "blue" })
  })
  const pair = Picture.record(rect(0, 0, 8, 4), (c) => {
    c.drawPicture(pic).drawPicture(pic, Matrix.translate(4, 0))
  })
  const c = new Canvas(30, 20)
  c.translate(1, 1).drawPicture(pair, Matrix.scale(3), { alpha: 128 })
  for (const x of [1, 13]) {
    deepEqual(c.getPixel(x, 1), [0, 0, 255, 64])
    deepEqual(c.getPixel(x + 4, 5), [255, 0, 0, 64])
  }
  equal(c.getSaveCount(), 1)
})

test("recorders are reusable and reject changes to a finished recording", () => {
  const recorder = new PictureRecorder()
  const bounds = rect(1, 2, 30, 40)
  throws(() => recorder.finishRecordingAsPicture())
  const recorded = recorder.beginRecording(bounds)
  throws(() => recorder.beginRecording(bounds))
  recorded.drawPaint({ color: "blue" })
  const picture = recorder.finishRecordingAsPicture()
  deepEqual(picture.cullRect, bounds)
  throws(() => recorded.clear("red"))
  recorder.beginRecording(bounds).clear("red")
  const other = recorder.finishRecordingAsPicture()
  const canvas = new Canvas(2, 2)
  other.playback(canvas)
  deepEqual(canvas.getPixel(1, 1), [255, 0, 0, 255])
  picture.playback(canvas)
  deepEqual(canvas.getPixel(1, 1), [0, 0, 255, 255])
})
