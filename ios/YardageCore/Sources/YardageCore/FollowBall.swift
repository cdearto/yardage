// Following a struck ball through a video. Reads the clip once from the chosen
// moment, watching the marked ball; when it leaves its spot for good, picks the
// ball's path out of everything that moved in the frames after.

import Foundation

public struct Followed {
    public var track: Track  // video pixels, seconds
    public var frame: Double  // seconds between frames
    public var impact: Double  // time of the first frame with the ball gone
}

public enum FollowError: Error, LocalizedError {
    case faint
    case neverLeft
    case lost

    public var errorDescription: String? {
        switch self {
        case .faint:
            return "The ball doesn't stand out from the ground there. Move to a moment before the swing with the ball in view, and mark it again."
        case .neverLeft:
            return "Couldn't see the ball leave. Check that the circle is on the ball and the clip includes the strike."
        case .lost:
            return "Found the strike but couldn't follow the ball. It needs a few yards of flight in the picture, filmed from the side."
        }
    }
}

private let framesAfter = 28

/// Tracks the ball marked at `ball` (upright video pixels) from `from` seconds.
/// Returns nil if `alive` turns false part-way.
public func followBall(url: URL, ball: Ball, from: Double, alive: () -> Bool = { true }) async throws -> Followed? {
    let reader = try await FrameReader(url: url, from: from)
    defer { reader.cancel() }

    // Whole frames are shrunk for speed, keeping the ball a few pixels across.
    let longest = max(reader.info.width, reader.info.height)
    let n = max(1, min(longest / 960, Int(ball.r / 3.5)))
    let k = 1 / Double(n)
    let small = Ball(x: ball.x * k, y: ball.y * k, r: ball.r * k)
    let area = Double.pi * small.r * small.r

    var times: [Double] = []
    var smalls: [Gray?] = []
    var present: [Bool] = []
    var c0 = 0.0
    var seen = false  // the ball has been in its spot since the last false start
    var impact = -1
    var reason = FollowError.neverLeft

    while let (t, gray) = reader.next() {
        if !alive() { return nil }
        let c = contrast(gray, ball)
        if times.isEmpty {
            c0 = c
            if abs(c0) < 8 { throw FollowError.faint }
        }
        let here = c / c0 >= 0.5
        times.append(t)
        present.append(here)
        smalls.append(gray.shrunk(by: n))
        let i = times.count - 1
        // Only the frames around a strike are needed; let the rest go.
        let keep = impact < 0 ? 6 : i - impact + 4
        if i - keep >= 0 { smalls[i - keep] = nil }

        if impact < 0 {
            if here { seen = true }
            // Impact: the first frame where the ball is gone and stays gone.
            if seen && i >= 1 && !present[i] && !present[i - 1] { impact = i - 1 }
            continue
        }
        if i < impact + framesAfter + 2 { continue }

        // A club waggled over the ball covers it only briefly: if the ball came
        // back, that wasn't the strike.
        if present[(impact + 2)...i].contains(true) {
            impact = -1
            seen = false
            continue
        }
        var samples: [Sample] = []
        let thresh = Int(max(10, 0.15 * abs(contrast(smalls[max(0, impact - 2)] ?? gray.shrunk(by: n), small))))
        for f in max(2, impact - 1)...(i - 2) {
            guard let cur = smalls[f], let before = smalls[f - 2], let after = smalls[f + 2] else { continue }
            let blobs = movers(cur, before: before, after: after, thresh: thresh, minArea: max(2, area * 0.15), maxArea: max(30, area * 14))
            samples.append(Sample(t: times[f], blobs: blobs.map { Blob(x: $0.x / k, y: $0.y / k, area: $0.area / (k * k)) }))
        }
        let t0 = times[max(0, impact - 1)]
        if let found = findTrack(samples, startX: ball.x, startY: ball.y, from: t0, to: times[impact], tol: max(ball.r * 4, 12 / k)) {
            // The file's frame interval: the typical gap between frames.
            let gaps = zip(times.dropFirst(), times).map { $0 - $1 }.sorted()
            return Followed(track: found, frame: gaps[gaps.count / 2], impact: times[impact])
        }
        reason = .lost
        impact = -1
        seen = false
    }
    throw reason
}
