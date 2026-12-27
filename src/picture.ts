import { parseColor, type BlendMode, type Color } from "./color.js"
import { DrawingContext, type ClipOp, type PaintInput } from "./drawing.js"
import { Matrix, type Rect } from "./geometry.js"
import { Paint } from "./paint.js"
import type { Path } from "./path.js"

type Command = (target: DrawingContext, base: Matrix) => void

/** Record vector operations without allocating a pixel surface. */
class RecordingCanvas extends DrawingContext {
  #matrix = Matrix.identity
  #stack: Matrix[] = []
  #commands: Command[] | null = []
  private push(command: Command) {
    if (!this.#commands) throw new Error("Recording is finished")
    this.#commands.push(command)
  }
  save() {
    this.push((c) => c.save())
    return this.#stack.push(this.#matrix)
  }
  saveLayer(paint: PaintInput = {}) {
    const copy = new Paint(paint)
    this.push((c) => c.saveLayer(copy))
    return this.#stack.push(this.#matrix)
  }
  restore() {
    if (this.#stack.length) {
      this.push((c) => c.restore())
      this.#matrix = this.#stack.pop()!
    }
    return this
  }
  getSaveCount() {
    return this.#stack.length + 1
  }
  getTotalMatrix() {
    return this.#matrix
  }
  setMatrix(matrix: Matrix) {
    // A recorded reset returns to the caller's transform, even inside another picture.
    this.push((c, base) => c.setMatrix(base.concat(matrix)))
    this.#matrix = matrix
    return this
  }
  clipPath(path: Path, op: ClipOp = "intersect", antiAlias = false) {
    const copy = path.copy()
    this.push((c) => c.clipPath(copy, op, antiAlias))
    return this
  }
  drawColor(color: Color, mode: BlendMode = "srcOver") {
    const packed = parseColor(color)
    this.push((c) => c.drawColor(packed, mode))
    return this
  }
  drawPaint(paint: PaintInput) {
    const copy = new Paint(paint)
    this.push((c) => c.drawPaint(copy))
    return this
  }
  drawPath(path: Path, paint: PaintInput) {
    const geometry = path.copy(),
      copy = new Paint(paint)
    this.push((c) => c.drawPath(geometry, copy))
    return this
  }
  finish() {
    this.restoreToCount(1)
    const commands = this.#commands!
    this.#commands = null
    return commands
  }
}

export class Picture {
  readonly #commands: readonly Command[]
  readonly cullRect: Rect

  constructor(bounds: Rect, commands: readonly Command[]) {
    this.cullRect = Object.freeze({ ...bounds })
    this.#commands = commands.slice()
    Object.freeze(this)
  }
  static record(bounds: Rect, draw: (canvas: DrawingContext) => void): Picture {
    const recorder = new PictureRecorder()
    draw(recorder.beginRecording(bounds))
    return recorder.finishRecordingAsPicture()
  }
  playback(canvas: DrawingContext): void {
    canvas.withSave(() => {
      const base = canvas.getTotalMatrix()
      for (const command of this.#commands) command(canvas, base)
    })
  }
}

export class PictureRecorder {
  #session: { canvas: RecordingCanvas; bounds: Rect } | null = null
  beginRecording(bounds: Rect): DrawingContext {
    if (this.#session) throw new Error("A recording is already in progress")
    this.#session = { canvas: new RecordingCanvas(), bounds: { ...bounds } }
    return this.#session.canvas
  }
  finishRecordingAsPicture(): Picture {
    if (!this.#session) throw new Error("Start a recording first")
    const { canvas, bounds } = this.#session
    this.#session = null
    return new Picture(bounds, canvas.finish())
  }
}
