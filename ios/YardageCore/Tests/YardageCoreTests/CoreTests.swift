import XCTest
@testable import YardageCore

final class CoreTests: XCTestCase {
    // MARK: flight

    func testTourLaunchesCarryTourDistances() {
        for (mph, deg, rpm, carry) in [(167.0, 10.9, 2686.0, 275.0), (132, 12.1, 5361, 194), (120, 16.3, 7097, 172), (102, 24.2, 9304, 136)] {
            XCTAssertEqual(fly(Launch(mph: mph, deg: deg), rpm: rpm).carry, carry, accuracy: 4, "\(mph) mph")
        }
    }

    func testSpinAndReading() {
        let seven = clubs.first { $0.name == "7 Iron" }!
        XCTAssertEqual(assumedSpin(seven, Launch(mph: 120, deg: 16)), 7100)
        XCTAssertEqual(assumedSpin(nil, Launch(mph: 150, deg: 10.8)), 2700)
        let thin = reading(seven, Launch(mph: 105, deg: 9))
        XCTAssertTrue(thin[0].contains("88% of the tour average"), thin[0])
        XCTAssertTrue(thin[1].contains("Launched low: 9.0° against a usual 13 to 21°"), thin[1])
        XCTAssertTrue(thin[2].contains("16.3° launch would carry"), thin[2])
        XCTAssertEqual(reading(seven, Launch(mph: 105, deg: 17)).count, 2)
    }

    // MARK: ball finding

    func scene(_ w: Int, _ h: Int, _ discs: [(Double, Double, Double)]) -> Gray {
        var d = [UInt8](repeating: 60, count: w * h)
        for (cx, cy, r) in discs {
            for y in 0..<h { for x in 0..<w where hypot(Double(x) + 0.5 - cx, Double(y) + 0.5 - cy) <= r { d[y * w + x] = 230 } }
        }
        return Gray(w: w, h: h, d: d)
    }

    func testFitsTheBallAndNoticesItGone() throws {
        let g = scene(120, 120, [(62, 58, 11), (20, 100, 5)])
        let b = try XCTUnwrap(fitBall(g, x: 58, y: 60))
        XCTAssertEqual(b.x, 62, accuracy: 1)
        XCTAssertEqual(b.y, 58, accuracy: 1)
        XCTAssertEqual(b.r, 11, accuracy: 0.7)
        XCTAssertGreaterThan(contrast(g, b), 150)
        XCTAssertEqual(contrast(scene(120, 120, []), b), 0, accuracy: 1)
        XCTAssertNil(fitBall(scene(120, 120, []), x: 60, y: 60))
    }

    func testPicksTheBallOutOfClubAndClutter() throws {
        let dt = 1.0 / 240, vx = 9000.0, vy = -2400.0
        var samples: [Sample] = []
        for k in 0..<14 {
            let t = 1 + Double(k) * dt
            let since = t - (1 + 2.4 * dt)  // impact between frames 2 and 3
            var blobs = [Blob(x: 300 + Double((k * 37) % 50), y: 120 + Double((k * 91) % 60), area: 30)]
            if since > 0 {
                blobs.append(Blob(x: 100 + vx * since + (k % 2 == 1 ? 0.6 : -0.6), y: 400 + vy * since, area: 40))
                let a = since * 25  // the club: slower, and curling upwards
                blobs.append(Blob(x: 100 + 220 * sin(a), y: 400 - 220 * (1 - cos(a)), area: 90))
            }
            samples.append(Sample(t: t, blobs: blobs))
        }
        let tr = try XCTUnwrap(findTrack(samples, startX: 100, startY: 400, from: 1 + 2 * dt, to: 1 + 3 * dt, tol: 20))
        XCTAssertEqual(tr.vx, vx, accuracy: vx * 0.01)
        XCTAssertEqual(tr.vy, vy, accuracy: -vy * 0.02)
        XCTAssertGreaterThanOrEqual(tr.points.count, 9)
        XCTAssertNil(findTrack(Array(samples.prefix(3)), startX: 100, startY: 400, from: 1, to: 1.01, tol: 20))
    }

    // MARK: whole clips. Generated footage: a ball leaving at 138.7 mph and 13°, filmed at 240 fps.

    func clip(_ name: String) throws -> URL {
        try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "mp4", subdirectory: "Clips"))
    }

    func measure(_ name: String) async throws -> (mph: Double, deg: Double, frames: Int, ball: Ball, info: VideoInfo) {
        let url = try clip(name)
        let reader = try await FrameReader(url: url)
        let first = try XCTUnwrap(reader.next())
        reader.cancel()
        // A tap a little off the ball, as a thumb would be.
        let patch = first.gray.crop(x: 284 - 80, y: 608 - 80, w: 160, h: 160)
        let fit = try XCTUnwrap(fitBall(patch.gray, x: 80, y: 80))
        let ball = Ball(x: fit.x + Double(patch.x), y: fit.y + Double(patch.y), r: fit.r)
        let got = try await followBall(url: url, ball: ball, from: 0)
        let f = try XCTUnwrap(got)
        let pxPerM = ball.r * 2 / ballMetres
        let mph = hypot(f.track.vx, f.track.vy) / pxPerM * 2.2369363
        let deg = atan2(-f.track.vy, abs(f.track.vx)) * 180 / Double.pi
        print("RESULT \(name): \(String(format: "%.1f mph, %.1f deg", mph, deg)) from \(f.track.points.count) frames; ball \(ball); \(reader.info)")
        return (mph, deg, f.track.points.count, ball, reader.info)
    }

    func testMeasuresAShotFromAClip() async throws {
        let r = try await measure("shot240")
        XCTAssertEqual(r.info.width, 1280)
        XCTAssertEqual(r.info.fps, 240, accuracy: 1)
        XCTAssertEqual(r.ball.x, 280, accuracy: 1.5)
        XCTAssertEqual(r.ball.y, 612, accuracy: 1.5)
        XCTAssertEqual(r.mph, 138.7, accuracy: 138.7 * 0.06)
        XCTAssertEqual(r.deg, 13, accuracy: 1)
        XCTAssertGreaterThanOrEqual(r.frames, 5)
    }

    /// The same shot stored on its side with a rotation flag, as a phone held upright records.
    func testReadsAClipStoredOnItsSide() async throws {
        let r = try await measure("shot240-turned")
        XCTAssertEqual(r.info.width, 1280)
        XCTAssertEqual(r.info.height, 720)
        XCTAssertEqual(r.mph, 138.7, accuracy: 138.7 * 0.06)
        XCTAssertEqual(r.deg, 13, accuracy: 1)
    }

    // MARK: swing

    /// A stick figure whose hands go address, top, impact, finish.
    func swing(_ view: SwingView, headSway: Double = 0, hipShift: Double = 60, thrust: Double = 0, rise: Double = 0, back: Double = 0.75) -> [PoseFrame] {
        var frames: [PoseFrame] = []
        let a = 0.5, b = a + back, c = b + 0.25, d = c + 0.5
        var t = 0.0
        while t <= d + 0.45 {
            let s = t <= a ? 0 : t <= b ? (t - a) / back : t <= c ? 1 + (t - b) / 0.25 : t <= d ? 2 + (t - c) / 0.5 : 3
            let top = s <= 1 ? s : max(0, 2 - s)
            let hit = s <= 1 ? 0 : s <= 2 ? s - 1 : 1
            let handY = s <= 1 ? 620 - 380 * s : s <= 2 ? 240 + 380 * (s - 1) : 620 - 420 * (s - 2)
            var p = Pose()
            if view == .faceOn {
                let hip = 500 + hipShift * hit, turn = 1 - 0.75 * top
                p.lHip = Pt(x: hip + 45, y: 560); p.rHip = Pt(x: hip - 45, y: 560)
                p.lShoulder = Pt(x: 500 + 90 * turn, y: 360); p.rShoulder = Pt(x: 500 - 90 * turn, y: 360)
                p.nose = Pt(x: 500 - headSway * top, y: 290 - rise * hit)
                p.lWrist = Pt(x: 500 - 120 * top, y: handY); p.rWrist = Pt(x: 500 - 130 * top, y: handY)
                p.lElbow = Pt(x: (p.lShoulder.x + p.lWrist.x) / 2, y: (360 + handY) / 2)
            } else {
                let hip = 440 + thrust * hit
                p.lHip = Pt(x: hip, y: 560); p.rHip = Pt(x: hip, y: 560)
                p.lShoulder = Pt(x: hip + 130, y: 380); p.rShoulder = Pt(x: hip + 130, y: 380)
                p.nose = Pt(x: hip + 175, y: 320 - rise * hit)
                p.lWrist = Pt(x: hip + 150 - 60 * top, y: handY); p.rWrist = p.lWrist
                p.lKnee = Pt(x: hip + 40, y: 720); p.rKnee = p.lKnee
                p.lAnkle = Pt(x: hip + 10, y: 880); p.rAnkle = p.lAnkle
            }
            frames.append(PoseFrame(t: t, p: p))
            t += 1.0 / 60
        }
        return frames
    }

    func testFindsThePhasesAndReadsATidySwing() throws {
        let frames = swing(.faceOn)
        let ph = try findPhases(frames)
        XCTAssertEqual(frames[ph.address].t, 0.5, accuracy: 0.08)
        XCTAssertEqual(frames[ph.top].t, 1.25, accuracy: 0.04)
        XCTAssertEqual(frames[ph.impact].t, 1.5, accuracy: 0.04)
        XCTAssertEqual(frames[ph.finish].t, 2.0, accuracy: 0.06)
        let r = try analyzeSwing(frames, view: .faceOn, leftHanded: false)
        XCTAssertEqual(r.findings.map { $0.title }, [])
        XCTAssertEqual(r.facts[1].0, "Backswing")
    }

    func testNamesFaults() throws {
        let faceOn = try analyzeSwing(swing(.faceOn, headSway: 90, hipShift: 0, rise: 45, back: 0.4), view: .faceOn, leftHanded: false, timed: false)
        let titles = faceOn.findings.map { $0.title }
        for want in ["Head sways off the ball", "No shift to the lead side", "Standing up through the ball", "Quick backswing"] {
            XCTAssertTrue(titles.contains(want), "\(want) in \(titles)")
        }
        XCTAssertFalse(faceOn.facts.contains { $0.0 == "Backswing" })
        XCTAssertEqual(try analyzeSwing(swing(.downTheLine), view: .downTheLine, leftHanded: false).findings.map { $0.title }, [])
        let dtl = try analyzeSwing(swing(.downTheLine, thrust: 60, rise: 40), view: .downTheLine, leftHanded: false).findings.map { $0.title }
        XCTAssertTrue(dtl.contains("Early extension") && dtl.contains("Standing up through the ball"), "\(dtl)")
        XCTAssertThrowsError(try analyzeSwing(Array(swing(.faceOn).prefix(25)), view: .faceOn, leftHanded: false))
    }

    /// A real swing, when the build machine has fetched one (see the workflow).
    func testReadsARealSwing() async throws {
        guard let path = ProcessInfo.processInfo.environment["YARDAGE_SWING_CLIP"], FileManager.default.fileExists(atPath: path) else {
            throw XCTSkip("no real swing clip on this machine")
        }
        let url = URL(fileURLWithPath: path)
        let got = try await readPoses(url: url, from: 0, to: 60, rate: 20)
        let frames = try XCTUnwrap(got)
        XCTAssertGreaterThan(frames.count, 100)
        let r = try analyzeSwing(frames, view: .downTheLine, leftHanded: false, timed: false)
        let at = { (i: Int) in String(format: "%.2f", frames[i].t) }
        print("RESULT real swing: \(frames.count) poses; address \(at(r.phases.address)) top \(at(r.phases.top)) impact \(at(r.phases.impact)) finish \(at(r.phases.finish)); \(r.facts.map { "\($0.0)=\($0.1)" }.joined(separator: ", ")); findings \(r.findings.map { $0.title })")
        // In this slow-motion clip the club meets the ball at about 4.7 seconds.
        XCTAssertEqual(frames[r.phases.impact].t, 4.7, accuracy: 0.35)
        XCTAssertEqual(frames[r.phases.top].t, 3.9, accuracy: 0.4)
        XCTAssertEqual(frames[r.phases.address].t, 2.45, accuracy: 0.3)  // the club starts back at about 2.45 seconds
    }
}
