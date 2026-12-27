import test from "node:test"
import { deepEqual, equal, throws, ok } from "node:assert/strict"
import { Matrix, rect, ltrb, Path, PathMeasure } from "skia-typescript"

function near(x, y, tolerance = 1e-8) {
  ok(Math.abs(x - y) < tolerance, `${x} ≈ ${y}`)
}
test("affine order, rotation pivots, inverse, mapping and singularity", () => {
  const m = Matrix.translate(14, 9).concat(Matrix.scale(-2, 3)).concat(Matrix.skew(1, 0))
  deepEqual(m.mapPoint([3, 4]), [0, 21])
  deepEqual(m.invert().mapPoint([0, 21]), [3, 4])
  deepEqual(m.mapRect(rect(0, 0, 3, 4)), ltrb(0, 9, 14, 21))
  const [x, y] = Matrix.rotate(90, 10, 5).mapPoint([12, 6])
  near(x, 9)
  near(y, 7)
  near(Matrix.rotate(95).concat(Matrix.scale(-4, 2)).maxScale(), 4)
  equal(Matrix.scale(0).invert(), null)
  throws(() => new Matrix(NaN), RangeError)
})
test("implicit origin and continuation after close", () => {
  const p = new Path().lineTo(3, 0).lineTo(3, 3).close().lineTo(0, 7)
  deepEqual(p.flatten(), [
    {
      points: [
        [0, 0],
        [3, 0],
        [3, 3],
      ],
      closed: true,
    },
    {
      points: [
        [0, 0],
        [0, 7],
      ],
      closed: false,
    },
  ])
  deepEqual(p.getLastPoint(), [0, 7])
  const q = p.copy().offset(1, 2)
  deepEqual(q.getBounds(), rect(1, 2, 3, 7))
  deepEqual(p.getBounds(), rect(0, 0, 3, 7))
  p.addPath(p)
  equal(p.countVerbs(), 12)
  equal(p.reset().getLastPoint(), null)
  ok(p.isEmpty())
  throws(() => p.lineTo(1, Infinity))
})
test("tight bounds use interior extrema of cubic, quadratic and rational curves", () => {
  const q = new Path().moveTo(0, 0).quadTo(10, 20, 20, 0)
  deepEqual(q.getBounds(), rect(0, 0, 20, 20))
  deepEqual(q.computeTightBounds(), rect(0, 0, 20, 10))
  deepEqual(new Path().cubicTo(0, 20, 20, 20, 20, 0).computeTightBounds(), rect(0, 0, 20, 15))
  near(new Path().conicTo(5, 30, 10, 0, 0.5).computeTightBounds().bottom, 10)
  const circle = new Path().addCircle(15, 15, 10).transform(Matrix.rotate(30, 15, 15))
  const { left, top, right, bottom } = circle.computeTightBounds()
  near(left, 5)
  near(top, 5)
  near(right, 25)
  near(bottom, 25)
})
test("direction, implicit fill closure, holes and inverse fills", () => {
  const p = new Path().addRect(rect(0, 0, 12, 12)).addCircle(6, 6, 4)
  ok(p.contains(6, 6))
  ok(!p.setFillType("evenOdd").contains(6, 6))
  ok(p.setFillType("inverseEvenOdd").contains(6, 6))
  ok(p.contains(20, 20))
  ok(!p.contains(1, 1))
  const ring = new Path().addCircle(0, 0, 12).addOval(rect(-6, -6, 12, 12), "ccw")
  ok(!ring.contains(0, 0))
  ok(ring.contains(9, 1))
  ok(new Path().moveTo(0, 0).lineTo(6, 6).lineTo(0, 6).contains(1, 3))
  ok(new Path().addRoundRect(rect(0, 0, 12, 12), 3, 3, "ccw").contains(6, 2))
})
test("SVG relative, smooth, arc, close, compact numbers and invalid data", () => {
  const d = "m2,1 h16v10l-4 2q-4 0-5-2t-6-2z M30 10a10 10 0 0 1 20 0c0 1 2 3 4 5s6 7 8 9"
  const path = Path.fromSVGString(d)
  const roundtrip = Path.fromSVGString(path.toSVGString())
  deepEqual(path.flatten(), roundtrip.flatten())
  ok(path.contains(5, 4))
  ok(Path.fromSVGString(new Path().addCircle(0, 0, 7).toSVGString()).contains(0, 0))
  throws(() => Path.fromSVGString("M 10 5 L 4 Z"), SyntaxError)
  throws(() => path.flatten(0), RangeError)
})
test("measure distance, unit tangent, contour selection and segments", () => {
  const p = new Path().moveTo(1, 1).lineTo(4, 1).lineTo(4, 5).moveTo(10, 10).lineTo(8, 10).close()
  const m = new PathMeasure(p)
  equal(m.getLength(), 7)
  deepEqual(m.getPosTan(5), { position: [4, 3], tangent: [0, 1] })
  deepEqual(m.getPosTan(-1).position, [1, 1])
  deepEqual(m.getPosTan(99).position, [4, 5])
  deepEqual(m.getSegment(2, 5).flatten()[0].points, [
    [3, 1],
    [4, 1],
    [4, 3],
  ])
  equal(m.getSegment(7, 4), null)
  ok(m.nextContour())
  ok(m.isClosed())
  equal(m.getLength(), 4)
  ok(!m.nextContour())
  equal(new PathMeasure(p, true).getLength(), 12)
  equal(new PathMeasure(new Path()).getPosTan(2), null)
  near(new PathMeasure(new Path().addCircle(0, 0, 10)).getLength(), Math.PI * 20, 0.03)
  near(new PathMeasure(new Path().addArc(rect(0, 0, 20, 20), 90, -180)).getLength(), Math.PI * 10, 0.02)
})
