// Finding a golf ball in video frames: plain functions over grayscale pixels.
// The same method as the web app's lib/balltrack.ts.

import Foundation

public struct Gray {
    public let w: Int
    public let h: Int
    public var d: [UInt8]

    public init(w: Int, h: Int, d: [UInt8]) {
        self.w = w
        self.h = h
        self.d = d
    }

    /// A copy of the rectangle at (x, y), clipped to the picture.
    public func crop(x: Int, y: Int, w cw: Int, h ch: Int) -> (gray: Gray, x: Int, y: Int) {
        let x0 = max(0, min(w - 1, x)), y0 = max(0, min(h - 1, y))
        let x1 = max(x0 + 1, min(w, x + cw)), y1 = max(y0 + 1, min(h, y + ch))
        var out = [UInt8](repeating: 0, count: (x1 - x0) * (y1 - y0))
        for row in y0..<y1 {
            let src = row * w + x0
            let dst = (row - y0) * (x1 - x0)
            out.replaceSubrange(dst..<(dst + x1 - x0), with: d[src..<(src + x1 - x0)])
        }
        return (Gray(w: x1 - x0, h: y1 - y0, d: out), x0, y0)
    }

    /// Shrinks by a whole number, averaging each block of pixels.
    public func shrunk(by n: Int) -> Gray {
        if n <= 1 { return self }
        let ow = w / n, oh = h / n
        var out = [UInt8](repeating: 0, count: ow * oh)
        d.withUnsafeBufferPointer { src in
            out.withUnsafeMutableBufferPointer { dst in
                for y in 0..<oh {
                    for x in 0..<ow {
                        var sum = 0
                        for dy in 0..<n {
                            let row = (y * n + dy) * w + x * n
                            for dx in 0..<n { sum += Int(src[row + dx]) }
                        }
                        dst[y * ow + x] = UInt8(sum / (n * n))
                    }
                }
            }
        }
        return Gray(w: ow, h: oh, d: out)
    }
}

public struct Ball: Equatable {
    public var x: Double
    public var y: Double
    public var r: Double

    public init(x: Double, y: Double, r: Double) {
        self.x = x
        self.y = y
        self.r = r
    }
}

public struct Blob {
    public var x: Double
    public var y: Double
    public var area: Double

    public init(x: Double, y: Double, area: Double) {
        self.x = x
        self.y = y
        self.area = area
    }
}

/// Diameter of a golf ball, metres.
public let ballMetres = 0.04267

/// Connected groups of set pixels in `mask` (4-neighbour), with centroid and area.
func components(_ mask: inout [UInt8], w: Int, h: Int) -> [Blob] {
    var out: [Blob] = []
    var stack: [Int] = []
    for start in 0..<mask.count where mask[start] == 1 {
        var area = 0.0, sx = 0.0, sy = 0.0
        mask[start] = 2
        stack.append(start)
        while let p = stack.popLast() {
            let x = p % w
            let y = p / w
            area += 1
            sx += Double(x)
            sy += Double(y)
            if x > 0 && mask[p - 1] == 1 { mask[p - 1] = 2; stack.append(p - 1) }
            if x < w - 1 && mask[p + 1] == 1 { mask[p + 1] = 2; stack.append(p + 1) }
            if y > 0 && mask[p - w] == 1 { mask[p - w] = 2; stack.append(p - w) }
            if y < h - 1 && mask[p + w] == 1 { mask[p + w] = 2; stack.append(p + w) }
        }
        out.append(Blob(x: sx / area + 0.5, y: sy / area + 0.5, area: area))
    }
    return out
}

/// Fits a circle to the ball near (x, y). The ball is the bright spot nearest
/// the tap; its edge is where brightness falls halfway to the surrounding
/// ground. Rays cast outwards find that edge, so a club or tee touching the
/// ball only spoils a few of them. Nil when nothing ball-like is there.
public func fitBall(_ g: Gray, x: Double, y: Double) -> Ball? {
    func at(_ px: Double, _ py: Double) -> Double {
        let xi = Int((px - 0.5).rounded()), yi = Int((py - 0.5).rounded())
        return xi < 0 || yi < 0 || xi >= g.w || yi >= g.h ? -1 : Double(g.d[yi * g.w + xi])
    }
    let ground = Double(g.d.sorted()[g.d.count / 2])

    // Brightest spot (averaged over 3x3) within reach of the tap.
    let reach = max(8, Double(min(g.w, g.h)) * 0.12)
    var peak = -1.0, cx = x, cy = y
    let ya = max(1, Int((y - reach).rounded(.down))), yb = min(g.h - 2, Int((y + reach).rounded(.up)))
    let xa = max(1, Int((x - reach).rounded(.down))), xb = min(g.w - 2, Int((x + reach).rounded(.up)))
    if ya > yb || xa > xb { return nil }
    for py in ya...yb {
        for px in xa...xb {
            if hypot(Double(px) - x, Double(py) - y) > reach { continue }
            var v = 0.0
            for dy in -1...1 { for dx in -1...1 { v += Double(g.d[(py + dy) * g.w + px + dx]) } }
            if v > peak { peak = v; cx = Double(px) + 0.5; cy = Double(py) + 0.5 }
        }
    }
    peak /= 9
    if peak - ground < 20 { return nil }
    let edge = (peak + ground) / 2
    let limit = Double(min(g.w, g.h)) / 2

    func run(_ dx: Double, _ dy: Double) -> Double {
        var d = 0.0
        while d < limit && at(cx + dx * d, cy + dy * d) >= edge { d += 0.25 }
        return d
    }
    // Start from the middle of the bright spot: midpoints of the chords through it.
    for _ in 0..<2 {
        cx += (run(1, 0) - run(-1, 0)) / 2
        cy += (run(0, 1) - run(0, -1)) / 2
    }

    let rays = 24
    var dist = [Double](repeating: 0, count: rays)
    var r = 0.0
    for _ in 0..<4 {
        for i in 0..<rays {
            let a = Double(i) / Double(rays) * 2 * Double.pi
            dist[i] = max(0, run(cos(a), sin(a)) - 0.125)
        }
        r = dist.sorted()[rays / 2]
        if r < 2 || r >= limit { return nil }
        // Re-centre from opposite rays, ignoring ones that ran off along something else.
        var sx = 0.0, sy = 0.0, n = 0.0
        for i in 0..<(rays / 2) {
            let j = i + rays / 2
            if dist[i] > r * 1.6 || dist[j] > r * 1.6 { continue }
            let a = Double(i) / Double(rays) * 2 * Double.pi
            sx += cos(a) * (dist[i] - dist[j])
            sy += sin(a) * (dist[i] - dist[j])
            n += 1
        }
        if n < Double(rays) / 4 { return nil }
        cx += sx / n
        cy += sy / n
    }
    let good = dist.filter { abs($0 - r) <= r * 0.3 + 0.5 }.count
    return Double(good) >= Double(rays) * 0.6 ? Ball(x: cx, y: cy, r: r) : nil
}

/// How much the ball stands out from the ground around it: mean brightness
/// inside the ball minus the mean of a ring just outside. Near zero once the
/// ball has gone.
public func contrast(_ g: Gray, _ b: Ball) -> Double {
    var inner = 0.0, ni = 0.0, ring = 0.0, nr = 0.0
    let R = b.r * 2.2
    let ya = max(0, Int((b.y - R).rounded(.down))), yb = min(g.h - 1, Int((b.y + R).rounded(.up)))
    let xa = max(0, Int((b.x - R).rounded(.down))), xb = min(g.w - 1, Int((b.x + R).rounded(.up)))
    if ya > yb || xa > xb { return 0 }
    for y in ya...yb {
        for x in xa...xb {
            let d = hypot(Double(x) + 0.5 - b.x, Double(y) + 0.5 - b.y)
            let v = Double(g.d[y * g.w + x])
            if d <= b.r * 0.8 { inner += v; ni += 1 } else if d >= b.r * 1.5 && d <= R { ring += v; nr += 1 }
        }
    }
    return ni > 0 && nr > 0 ? inner / ni - ring / nr : 0
}

/// Things that are in `cur` but in neither `before` nor `after`: fast movers.
/// The ground and the slow-moving golfer cancel out; the ball, the club and
/// flying turf remain.
public func movers(_ cur: Gray, before: Gray, after: Gray, thresh: Int, minArea: Double, maxArea: Double) -> [Blob] {
    let n = cur.d.count
    var mask = [UInt8](repeating: 0, count: n)
    cur.d.withUnsafeBufferPointer { c in
        before.d.withUnsafeBufferPointer { b in
            after.d.withUnsafeBufferPointer { a in
                mask.withUnsafeMutableBufferPointer { m in
                    for i in 0..<n {
                        let v = Int(c[i])
                        let d1 = abs(v - Int(b[i])), d2 = abs(v - Int(a[i]))
                        m[i] = min(d1, d2) > thresh ? 1 : 0
                    }
                }
            }
        }
    }
    return Array(
        components(&mask, w: cur.w, h: cur.h)
            .filter { $0.area >= minArea && $0.area <= maxArea }
            .sorted { $0.area > $1.area }
            .prefix(24))
}

public struct Sample {
    public var t: Double
    public var blobs: [Blob]

    public init(t: Double, blobs: [Blob]) {
        self.t = t
        self.blobs = blobs
    }
}

public struct TrackPoint {
    public var t: Double
    public var x: Double
    public var y: Double
}

public struct Track {
    public var vx: Double  // pixels per second, +x right
    public var vy: Double  // pixels per second, +y down
    public var points: [TrackPoint]
}

/// The ball's path out of a pile of moving blobs. Over the first few metres a
/// golf ball flies in a nearly straight line at a nearly steady speed, starting
/// from where it sat at about the moment it vanished. This looks for the
/// straight, steady run of blobs that fits that story with the most frames
/// behind it; between close contenders the faster one wins, since the ball
/// leaves faster than the club that hit it.
public func findTrack(_ samples: [Sample], startX: Double, startY: Double, from: Double, to: Double, tol: Double) -> Track? {
    guard samples.count > 1 else { return nil }
    let frame = (samples[samples.count - 1].t - samples[0].t) / Double(samples.count - 1)
    let slack = frame * 1.5
    var found: [(n: Int, speed: Double, pts: [TrackPoint])] = []
    var most = 3

    for i in 0..<samples.count {
        for j in (i + 1)..<min(samples.count, i + 7) where j > i {
            let dt = samples[j].t - samples[i].t
            if dt <= 0 { continue }
            for a in samples[i].blobs {
                let ax = a.x - startX, ay = a.y - startY
                let far = hypot(ax, ay)
                if far < tol { continue }  // still on top of where the ball sat
                for b in samples[j].blobs {
                    let vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt
                    let speed = hypot(vx, vy)
                    if speed * frame < tol * 0.25 { continue }  // barely moving
                    if ax * vx + ay * vy <= 0 { continue }  // heading back towards the start
                    if vy > 0.2 * abs(vx) || -vy > 3 * abs(vx) { continue }  // into the ground, or straight up
                    if abs(ax * vy - ay * vx) / speed > tol { continue }  // line misses the start
                    let t0 = samples[i].t - far / speed
                    if t0 < from - slack || t0 > to + slack { continue }

                    var pts: [TrackPoint] = []
                    for s in samples where s.t > t0 {
                        let px = startX + vx * (s.t - t0), py = startY + vy * (s.t - t0)
                        var nd = tol + 0.04 * speed * (s.t - t0)
                        var near: Blob?
                        for c in s.blobs {
                            let d = hypot(c.x - px, c.y - py)
                            if d < nd { nd = d; near = c }
                        }
                        if let near { pts.append(TrackPoint(t: s.t, x: near.x, y: near.y)) }
                    }
                    if pts.count < 3 { continue }
                    if pts.count > most {
                        most = pts.count
                        found = found.filter { $0.n >= most - 1 }
                    }
                    if pts.count >= most - 1 { found.append((pts.count, speed, pts)) }
                }
            }
        }
    }
    let top = found.filter { $0.n == most }
    guard var best = top.max(by: { $0.speed < $1.speed }) else { return nil }
    if let quicker = found.filter({ $0.speed > best.speed * 1.25 }).max(by: { $0.speed < $1.speed }) { best = quicker }

    // Least-squares line through the chosen points, each axis against time; then
    // re-pick each frame's blob against that line and fit again, which drops a
    // club blob picked up while club and ball were still close together.
    var pts = best.pts
    var fit: (vx: Double, vy: Double)?
    for pass in 0..<3 {
        let n = Double(pts.count)
        if pts.count < 3 { return nil }
        let tm = pts.reduce(0) { $0 + $1.t } / n
        let xm = pts.reduce(0) { $0 + $1.x } / n
        let ym = pts.reduce(0) { $0 + $1.y } / n
        var stt = 0.0, stx = 0.0, sty = 0.0
        for p in pts {
            stt += (p.t - tm) * (p.t - tm)
            stx += (p.t - tm) * (p.x - xm)
            sty += (p.t - tm) * (p.y - ym)
        }
        if stt == 0 { return nil }
        let vx = stx / stt, vy = sty / stt
        fit = (vx, vy)
        if pass == 2 { break }
        var next: [TrackPoint] = []
        for s in samples {
            let px = xm + vx * (s.t - tm), py = ym + vy * (s.t - tm)
            if (px - startX) * vx + (py - startY) * vy < 0 { continue }  // before impact
            var nd = tol * 0.6
            var near: Blob?
            for c in s.blobs {
                let d = hypot(c.x - px, c.y - py)
                if d < nd && hypot(c.x - startX, c.y - startY) > tol * 1.5 { nd = d; near = c }
            }
            if let near { next.append(TrackPoint(t: s.t, x: near.x, y: near.y)) }
        }
        if next.count < 3 { break }
        pts = next
    }
    guard let fit else { return nil }
    return Track(vx: fit.vx, vy: fit.vy, points: pts)
}
