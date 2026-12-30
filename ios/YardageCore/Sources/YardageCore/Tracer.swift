// A shot tracer from behind the ball. Filmed down the line, the ball climbs
// away into the sky and is soon too small to see, so the whole flight can't be
// followed pixel by pixel. Instead: find the ball in the frames where it can be
// seen, then find the one flight (speed, launch angle, start direction) whose
// path, seen through this camera, passes through those sightings. That flight
// gives the tracer line all the way to landing, and the yardage.
//
// The camera is worked out from two things in the picture: the size of the
// ball at rest, which says how far away it is, and a point tapped on the far
// ground, which says where level is and where the shot was aimed. What is still
// assumed is the lens: the phone's main camera at 1x.
// The same method as the web app's lib/tracer.ts.

import Foundation

public struct TraceCamera {
    public var w: Double
    public var h: Double
    public var f: Double  // focal length in pixels
    public var back: Double  // metres behind the ball
    public var up: Double  // metres above the ground
    public var yaw: Double  // radians the camera points right of the ball
    public var pitch: Double  // radians the camera points above level
    public var aim: Double  // degrees right of the ball that the far point lies

    public init(w: Double, h: Double, f: Double, back: Double, up: Double, yaw: Double, pitch: Double, aim: Double = 0) {
        self.w = w
        self.h = h
        self.f = f
        self.back = back
        self.up = up
        self.yaw = yaw
        self.pitch = pitch
        self.aim = aim
    }
}

/// Where a point shows in the picture. x is metres right of the ball, y up, z away from the camera past the ball.
public func project(_ c: TraceCamera, x: Double, y: Double, z: Double) -> (x: Double, y: Double)? {
    let vy = y - c.up, vz = z + c.back
    let right = x * cos(c.yaw) - vz * sin(c.yaw)
    let fwd0 = x * sin(c.yaw) + vz * cos(c.yaw)
    let fwd = fwd0 * cos(c.pitch) + vy * sin(c.pitch)
    let upw = vy * cos(c.pitch) - fwd0 * sin(c.pitch)
    if fwd <= 0.05 { return nil }
    return (c.w / 2 + c.f * right / fwd, c.h / 2 - c.f * upw / fwd)
}

/// The camera, placed from the ball at rest (centre and radius in pixels) and a
/// point on the ground far away, such as the flag. A phone's main camera sees
/// about 65 degrees along the long side of its video.
public func traceCamera(width: Int, height: Int, ball: Ball, farX: Double, farY: Double, longFov: Double = 65) -> TraceCamera {
    let w = Double(width), h = Double(height)
    let f = max(w, h) / 2 / tan(longFov * Double.pi / 360)
    let range = f * (ballMetres / 2) / ball.r  // metres from the lens to the ball
    // A level line of sight lands on the far point's row, which fixes the tilt.
    let pitch = atan((farY - h / 2) / f)
    var cam = TraceCamera(w: w, h: h, f: f, back: range, up: 0.5, yaw: 0, pitch: pitch)
    // Raise or lower the camera, and turn it, until the ball lands on its pixel.
    for _ in 0..<30 {
        cam.back = max(0.01, range * range - cam.up * cam.up).squareRoot()
        guard let p = project(cam, x: 0, y: 0, z: 0) else { break }
        cam.yaw += atan((p.x - ball.x) / f)
        cam.up = min(range * 0.98, max(0.02, cam.up + (ball.y - p.y) / f * range))
    }
    cam.aim = (cam.yaw + atan((farX - w / 2) * cos(pitch) / f)) * 180 / Double.pi
    return cam
}

/// Where the ball is at each of `times` (seconds after launch, rising): metres
/// downrange and metres up. It stays put once it lands.
public func positions(_ l: Launch, rpm: Double, at times: [Double]) -> (x: [Double], y: [Double], land: Double) {
    let R = 0.021335, M = 0.04593, rho = 1.225, G = 9.81
    let area = Double.pi * R * R
    let v0 = l.mph * 0.44704
    let a = l.deg * Double.pi / 180
    var vx = v0 * cos(a), vy = v0 * sin(a)
    var x = 0.0, y = 0.0, t = 0.0, land = Double.infinity
    var w = rpm * 2 * Double.pi / 60
    let dt = 0.005
    var xs = [Double](repeating: 0, count: times.count), ys = xs
    for i in times.indices {
        while t < times[i] && land == Double.infinity {
            let s = hypot(vx, vy)
            let spin = w * R / s
            let cd = 0.135 + 0.29 * spin
            let cl = 0.205 * spin / (0.106 + spin)
            let k = 0.5 * rho * area * s / M
            vx += -k * (cd * vx + cl * vy) * dt
            vy += (-G + k * (cl * vx - cd * vy)) * dt
            x += vx * dt
            y += vy * dt
            w *= exp(-dt / 25)
            t += dt
            if y <= 0 && t > dt {
                y = 0
                land = t
            }
        }
        xs[i] = x
        ys[i] = y
    }
    return (xs, ys, land)
}

public struct TracePoint {
    public var t: Double  // seconds after impact
    public var x: Double  // pixels
    public var y: Double
    public var yd: Double  // yards downrange so far
}

public struct Trace {
    public var mph: Double
    public var deg: Double  // launch angle
    public var side: Double  // start direction in degrees, + right of the camera's line to the ball
    public var carry: Double  // yards
    public var time: Double  // seconds in the air
    public var seen: Int  // frames the ball was found in
    public var points: [TracePoint]  // the flight as it appears, every 1/60 s until it lands
}

public struct FitOptions {
    /// How far out the given impact time may be, in seconds either way. From
    /// behind, the ball's first few positions say how fast it is going only if
    /// the moment it was struck is known to a few milliseconds, and a camera
    /// knows it to within a frame. So the fit finds the moment too.
    public var slack: Double
    /// Ball speeds worth considering, mph: what the chosen club can do.
    public var mph: ClosedRange<Double>

    public init(slack: Double = 0, mph: ClosedRange<Double> = 40...190) {
        self.slack = slack
        self.mph = mph
    }
}

private struct Scored {
    var mph: Double
    var deg: Double
    var side: Double
    var dt: Double
    var sum: Double
    var hits: Int
    var last: Int
    var x: [Double]
}

/// The flight that best explains where small moving things were seen after
/// impact. `samples` are blob positions by frame with `t` in seconds after
/// impact; most blobs are not the ball. `spin` gives the backspin to assume for
/// a launch. Returns nil when no flight accounts for a steady run of frames.
public func fitTrace(_ samples: [Sample], camera cam: TraceCamera, spin: (Launch) -> Double, tol: Double, options: FitOptions = FitOptions()) -> Trace? {
    let slack = options.slack
    let lo = options.mph.lowerBound, hi = options.mph.upperBound
    let rad = Double.pi / 180
    // Only what lies up and away from the ball can be the ball: that leaves out the golfer beside it.
    let rest = project(cam, x: 0, y: 0, z: 0)
    func ahead(_ b: Blob) -> Bool {
        guard let rest else { return true }
        return b.y < rest.y + tol && abs(b.x - rest.x) <= (rest.y + tol - b.y) * 1.2 + tol
    }
    let frames: [Sample] = samples
        .filter { $0.t > -slack }
        .map { Sample(t: $0.t, blobs: Array($0.blobs.filter(ahead).prefix(16))) }
        .filter { !$0.blobs.isEmpty }
    let N = frames.count
    if N < 5 { return nil }
    // For the first pass: every early frame, where the ball's distance shows, and a spread of the rest.
    let early = min(N, 12)
    let every = max(1, Int((Double(N - early) / 12).rounded(.up)))
    let pass = (0..<N).filter { $0 < early || ($0 - early) % every == 0 }
    let all = Array(0..<N)

    // How far the nearest blob is from the path in each frame, at most `cap`.
    // `dt` moves the impact earlier (+) or later (-); a frame from before impact counts as a miss.
    func cost(_ mph: Double, _ deg: Double, _ side: Double, _ dt: Double, cap: Double, path: (x: [Double], y: [Double], land: Double)? = nil, only: [Int]? = nil) -> (sum: Double, hits: Int, last: Int) {
        let p = path ?? positions(Launch(mph: mph, deg: deg), rpm: spin(Launch(mph: mph, deg: deg)), at: frames.map { max(0, $0.t + dt) })
        let sn = sin(side * rad), cs = cos(side * rad)
        var sum = 0.0, hits = 0, last = 0, first = -1, gap = 0
        for i in only ?? all {
            var best = cap
            if frames[i].t + dt > 0, let at = project(cam, x: p.x[i] * sn, y: p.y[i], z: p.x[i] * cs) {
                for b in frames[i].blobs {
                    let d = hypot(b.x - at.x, b.y - at.y)
                    if d < best { best = d }
                }
            }
            // Sightings count as the ball while they keep coming; a stray speck long after the run has ended doesn't.
            if best < tol && gap <= 5 {
                hits += 1
                last = i + 1
                gap = 0
                if first < 0 { first = i }
            } else if first >= 0 {
                gap += 1
            }
            sum += best
        }
        return (sum, hits, first < 0 ? 0 : last - first)
    }

    // A wide net first: the right flight is a narrow target, so a path that is roughly right has to score.
    let wide = tol * 3
    var rough: [(mph: Double, deg: Double, side: Double, dt: Double, sum: Double)] = []
    let shifts: [Double] = slack > 0 ? [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map { $0 * slack } : [0]
    for dt in shifts {
        let times = frames.map { max(0, $0.t + dt) }
        var mph = max(20, (lo / 5).rounded(.down) * 5)
        while mph <= hi + 4.99 {
            var deg = 4.0
            while deg <= 50 {
                let launch = Launch(mph: mph, deg: deg)
                let path = positions(launch, rpm: spin(launch), at: times)
                var side = -14.0
                while side <= 14 {
                    rough.append((mph, deg, side, dt, cost(mph, deg, side, dt, cap: wide, path: path, only: pass).sum))
                    side += 2
                }
                deg += 2
            }
            mph += 5
        }
    }
    rough.sort { $0.sum < $1.sum }
    // The best few that aren't neighbours of each other.
    var starts: [(mph: Double, deg: Double, side: Double, dt: Double, sum: Double)] = []
    for r in rough {
        if starts.count >= 8 { break }
        if !starts.contains(where: { abs($0.mph - r.mph) <= 5 && abs($0.deg - r.deg) <= 2 && abs($0.side - r.side) <= 2 && $0.dt == r.dt }) {
            starts.append(r)
        }
    }

    // From each, walk downhill, drawing the net in as it goes.
    let unit: [Double] = [5, 2, 1, slack > 0 ? slack / 2 : 1]  // a comparable step in each of speed, launch, side and impact moment
    let dims = slack > 0 ? 4 : 3
    func at(_ x: [Double], cap: Double) -> Scored {
        let mph = min(hi, max(lo, x[0] * unit[0]))
        let deg = min(60, max(2, x[1] * unit[1]))
        let side = x[2] * unit[2]
        let dt = slack > 0 ? min(slack, max(-slack, x[3] * unit[3])) : 0
        let c = cost(mph, deg, side, dt, cap: cap)
        return Scored(mph: mph, deg: deg, side: side, dt: dt, sum: c.sum, hits: c.hits, last: c.last, x: x)
    }
    var best: Scored?
    for s in starts {
        var x = Array([s.mph / unit[0], s.deg / unit[1], s.side / unit[2], s.dt / unit[3]].prefix(dims))
        for (cap, size) in [(wide, 1.0), (tol, 0.4), (tol * 0.5, 0.15)] {
            x = downhill({ at($0, cap: cap).sum }, start: x, size: size, evals: 140)
        }
        let end = at(x, cap: tol)
        if best == nil || end.sum < best!.sum { best = end }
    }
    guard var found = best else { return nil }

    // Speed is the hard one: more than one speed can look right from where the walk began.
    // So try every speed in turn, letting the other three settle around it, and keep the best.
    let from = found.x
    var mph = lo
    while mph <= hi {
        let m = mph / unit[0]
        let moments: [Double] = slack > 0 ? [-1.6, -0.8, 0, 0.8, 1.6] : [0]
        for shift in moments {
            let start: [Double] = slack > 0 ? [from[1], from[2], shift] : [from[1], from[2]]
            let settled = downhill({ at([m] + $0, cap: wide).sum }, start: start, size: 0.4, evals: 40)
            let x = downhill({ at($0, cap: tol).sum }, start: [m] + settled, size: 0.15, evals: 60)
            let end = at(x, cap: tol)
            if end.sum < found.sum { found = end }
        }
        mph += 4
    }
    let polished = at(downhill({ at($0, cap: tol * 0.5).sum }, start: found.x, size: 0.08, evals: 80), cap: tol)
    if polished.sum <= found.sum { found = polished }

    // The ball is in most frames until it gets too small; clutter that happens to
    // sit near some path is in only a few. Ask for a steady run of sightings.
    if found.hits < 5 || Double(found.hits) < Double(found.last) * 0.5 { return nil }

    let launch = Launch(mph: found.mph, deg: found.deg)
    let grid = (0...720).map { Double($0) / 60 }
    let p = positions(launch, rpm: spin(launch), at: grid)
    let sn = sin(found.side * rad), cs = cos(found.side * rad)
    var points: [TracePoint] = []
    for i in grid.indices where grid[i] <= p.land + 1.0 / 60 {
        if let px = project(cam, x: p.x[i] * sn, y: p.y[i], z: p.x[i] * cs) {
            // Times are given against the impact the caller believed in, so replays stay in step with the clip.
            points.append(TracePoint(t: grid[i] - found.dt, x: px.x, y: px.y, yd: p.x[i] * 1.0936133))
        }
    }
    return Trace(mph: found.mph, deg: found.deg, side: found.side, carry: points.last?.yd ?? 0, time: p.land - found.dt, seen: found.hits, points: points)
}

/// Nelder and Mead's downhill simplex: the lowest point of `f` near `start`, without needing slopes.
private func downhill(_ f: ([Double]) -> Double, start: [Double], size: Double, evals: Int) -> [Double] {
    let n = start.count
    func mix(_ a: [Double], _ b: [Double], _ k: Double) -> [Double] {
        var out = a
        for i in 0..<n { out[i] = a[i] + k * (b[i] - a[i]) }
        return out
    }
    var pts: [(x: [Double], v: Double)] = [(start, f(start))]
    for i in 0..<n {
        var x = start
        x[i] += size
        pts.append((x, f(x)))
    }
    var used = n + 1
    while used < evals {
        pts.sort { $0.v < $1.v }
        let worst = pts[n]
        var mid = [Double](repeating: 0, count: n)
        for p in pts.prefix(n) { for i in 0..<n { mid[i] += p.x[i] / Double(n) } }
        let flip = mix(worst.x, mid, 2)
        let fv = f(flip)
        used += 1
        if fv < pts[0].v {
            let far = mix(worst.x, mid, 3)
            let xv = f(far)
            used += 1
            pts[n] = xv < fv ? (far, xv) : (flip, fv)
        } else if fv < pts[n - 1].v {
            pts[n] = (flip, fv)
        } else {
            let near = mix(worst.x, mid, fv < worst.v ? 1.5 : 0.5)
            let nv = f(near)
            used += 1
            if nv < min(fv, worst.v) {
                pts[n] = (near, nv)
            } else {
                for i in 1...n {
                    let x = mix(pts[0].x, pts[i].x, 0.5)
                    pts[i] = (x, f(x))
                    used += 1
                }
            }
        }
    }
    return pts.min { $0.v < $1.v }!.x
}

/// Small things that differ from a reference frame: the ball against the sky, among other clutter.
public func specks(_ cur: Gray, ref: Gray, thresh: Int, maxArea: Double) -> [Blob] {
    let w = cur.w, h = cur.h
    guard ref.w == w, ref.h == h else { return [] }
    var mask = [UInt8](repeating: 0, count: w * h)
    var out: [Blob] = []
    var stack: [Int] = []
    // Raw pointers: this runs over every pixel of every frame after the strike.
    cur.d.withUnsafeBufferPointer { a in
        ref.d.withUnsafeBufferPointer { b in
            mask.withUnsafeMutableBufferPointer { m in
                for i in 0..<(w * h) where abs(Int(a[i]) - Int(b[i])) > thresh { m[i] = 1 }
                for start in 0..<(w * h) where m[start] == 1 {
                    var area = 0, sx = 0, sy = 0
                    m[start] = 2
                    stack.append(start)
                    while let q = stack.popLast() {
                        let x = q % w, y = q / w
                        area += 1
                        sx += x
                        sy += y
                        if x > 0 && m[q - 1] == 1 { m[q - 1] = 2; stack.append(q - 1) }
                        if x < w - 1 && m[q + 1] == 1 { m[q + 1] = 2; stack.append(q + 1) }
                        if y > 0 && m[q - w] == 1 { m[q - w] = 2; stack.append(q - w) }
                        if y < h - 1 && m[q + w] == 1 { m[q + w] = 2; stack.append(q + w) }
                    }
                    if Double(area) <= maxArea {
                        out.append(Blob(x: Double(sx) / Double(area) + 0.5, y: Double(sy) / Double(area) + 0.5, area: Double(area)))
                    }
                }
            }
        }
    }
    return Array(out.sorted { $0.area > $1.area }.prefix(80))
}

public struct Sighted {
    public var samples: [Sample]  // small things that changed, per frame after impact: video pixels, video seconds
    public var frame: Double  // seconds between frames
    public var impact: Double  // video time of impact
}

/// For a clip filmed from behind: finds the strike, then notes in each frame
/// after it every small thing that differs from the picture just before
/// impact. One of those, in most frames, is the ball against the sky; picking
/// it out is left to `fitTrace`. Returns nil if `alive` turns false part-way.
public func followFlight(url: URL, ball: Ball, from: Double, alive: () -> Bool = { true }) async throws -> Sighted? {
    let reader = try await FrameReader(url: url, from: from)
    defer { reader.cancel() }
    // The ball in flight is a pixel or two across, so frames are kept as large as is practical.
    let n = max(1, (max(reader.info.width, reader.info.height) + 1919) / 1920)
    let k = 1 / Double(n)
    // Close to the camera the ball is a streak several balls long, and those first frames matter most.
    let maxArea = max(40, Double.pi * (ball.r * k) * (ball.r * k) * 8)

    var c0 = 0.0
    var thresh = 10
    var times: [Double] = []
    var ref: Gray?  // the picture when the ball was last in its spot
    var lastPresent = 0.0
    var goneAt: Double?
    var impact = 0.0
    var samples: [Sample] = []

    while let (t, gray) = reader.next() {
        if !alive() { return nil }
        let c = contrast(gray, ball)
        if times.isEmpty {
            c0 = c
            if abs(c0) < 8 { throw FollowError.faint }
            thresh = Int(max(10, 0.12 * abs(c0)))
        }
        times.append(t)
        // A club waggled over the ball covers it only briefly: if the ball is
        // back within a quarter second, that wasn't the strike.
        if c / c0 >= 0.5 && (goneAt == nil || t - (goneAt ?? t) < 0.25) {
            ref = gray.shrunk(by: n)
            lastPresent = t
            goneAt = nil
            samples.removeAll()
            continue
        }
        guard let ref else { continue }
        if goneAt == nil {
            goneAt = t
            impact = (lastPresent + t) / 2
        }
        // At 240 frames a second every other frame is plenty for the fit.
        if let last = samples.last, t - last.t < 0.0075 { continue }
        let blobs = specks(gray.shrunk(by: n), ref: ref, thresh: thresh, maxArea: maxArea)
        samples.append(Sample(t: t, blobs: blobs.map { Blob(x: $0.x / k, y: $0.y / k, area: $0.area / (k * k)) }))
        if t - impact > 2.5 { break }
    }
    guard goneAt != nil, samples.count >= 5, times.count >= 3 else { throw FollowError.neverLeft }
    let gaps = zip(times.dropFirst(), times).map { $0 - $1 }.sorted()
    return Sighted(samples: samples, frame: gaps[gaps.count / 2], impact: impact)
}
