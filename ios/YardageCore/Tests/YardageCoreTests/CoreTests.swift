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

    // MARK: shot tracer

    /// A phone 3 m behind the ball and 1 m up, in a 1080 x 1920 picture, and what it sees.
    func tracerScene() -> (truth: TraceCamera, ball: Ball, farX: Double, farY: Double) {
        let f = 1920.0 / 2 / tan(65 * Double.pi / 360)
        let truth = TraceCamera(w: 1080, h: 1920, f: f, back: 3, up: 1, yaw: -0.05, pitch: 0.06)
        let b = project(truth, x: 0, y: 0, z: 0)!
        let flag = project(truth, x: 8, y: 0, z: 250)!
        return (truth, Ball(x: b.x, y: b.y, r: f * 0.021335 / hypot(3, 1)), flag.x, flag.y)
    }

    func testFindsTheCameraFromTheBallAndAFarPoint() {
        let s = tracerScene()
        let cam = traceCamera(width: 1080, height: 1920, ball: s.ball, farX: s.farX, farY: s.farY)
        XCTAssertEqual(cam.back, 3, accuracy: 0.05)
        XCTAssertEqual(cam.up, 1, accuracy: 0.05)
        XCTAssertEqual(cam.pitch, 0.06, accuracy: 0.006)
        XCTAssertEqual(cam.aim, atan(8.0 / 253) * 180 / Double.pi, accuracy: 0.3)
        let at = project(cam, x: 0, y: 0, z: 0)!
        XCTAssertEqual(at.x, s.ball.x, accuracy: 1)
        XCTAssertEqual(at.y, s.ball.y, accuracy: 1)
        XCTAssertLessThan(project(cam, x: 0, y: 0, z: 50)!.y, at.y)
    }

    func testFitsAFlightToWhereTheBallWasSeen() throws {
        let s = tracerScene()
        let cam = traceCamera(width: 1080, height: 1920, ball: s.ball, farX: s.farX, farY: s.farY)
        let driver = clubs[0]
        let spin: (Launch) -> Double = { assumedSpin(driver, $0) }
        let truth = Launch(mph: 150, deg: 12)
        let times = (0..<90).map { (Double($0) + 0.5) / 60 }
        let p = positions(truth, rpm: spin(truth), at: times)
        let side = 3 * Double.pi / 180
        var seen: [Sample] = []
        var clutter: [Sample] = []
        for i in times.indices {
            var blobs = [Blob(x: Double(200 + (i * 97) % 300), y: Double(1500 + (i * 53) % 200), area: 4), Blob(x: Double(420 + (i * 31) % 40), y: Double(1200 + (i * 17) % 300), area: 6)]
            clutter.append(Sample(t: times[i], blobs: blobs))
            if let at = project(cam, x: p.x[i] * sin(side), y: p.y[i], z: p.x[i] * cos(side)) {
                blobs.append(Blob(x: at.x + (i % 2 == 0 ? -0.7 : 0.7), y: at.y + (i % 3 == 0 ? -0.5 : 0.5), area: 2))
            }
            seen.append(Sample(t: times[i], blobs: blobs))
        }
        let tr = try XCTUnwrap(fitTrace(seen, camera: cam, spin: spin, tol: 14))
        let carry = fly(truth, rpm: spin(truth)).carry
        print("RESULT fitted flight: \(String(format: "%.0f mph, %.1f deg, side %.1f, carry %.0f v %.0f", tr.mph, tr.deg, tr.side, tr.carry, carry)) in \(tr.seen) frames")
        XCTAssertEqual(tr.mph, 150, accuracy: 8)
        XCTAssertEqual(tr.deg, 12, accuracy: 1.5)
        XCTAssertEqual(tr.side, 3, accuracy: 1)
        XCTAssertEqual(tr.carry, carry, accuracy: carry * 0.08)
        XCTAssertGreaterThan(tr.points.count, 100)
        XCTAssertNil(fitTrace(clutter, camera: cam, spin: spin, tol: 14))
    }

    /// A phone gives 30 frames a second, so the strike falls anywhere in a 33 ms gap, and the
    /// ball is only seen for its first half second. The 54° wedge here carries about 90 yards.
    func testAWedgeReadsTheSameWheneverInTheFrameItWasStruck() throws {
        let s = tracerScene()
        let cam = traceCamera(width: 1080, height: 1920, ball: s.ball, farX: s.farX, farY: s.farY)
        let wedge = try XCTUnwrap(clubs.first { $0.name == "54° Wedge" })
        let spin: (Launch) -> Double = { assumedSpin(wedge, $0) }
        let truth = Launch(mph: 78, deg: 30)
        let carry = fly(truth, rpm: spin(truth)).carry
        XCTAssertEqual(speedRange(wedge), 39...95)
        for phase in [0.05, 0.5, 0.95] {
            let times = (0..<78).map { (Double($0) + phase) / 30 }
            let p = positions(truth, rpm: spin(truth), at: times)
            var seen: [Sample] = []
            for i in times.indices {
                var blobs: [Blob] = []
                if times[i] < 0.5, let at = project(cam, x: 0, y: p.y[i], z: p.x[i]) {
                    blobs.append(Blob(x: at.x + (i % 2 == 0 ? -1 : 1), y: at.y + (i % 3 == 0 ? -0.8 : 0.8), area: 3))
                }
                // What the app believes: impact was half a frame before the first frame without the ball.
                seen.append(Sample(t: times[i] - phase / 30 + 0.5 / 30, blobs: blobs))
            }
            let tr = try XCTUnwrap(fitTrace(seen, camera: cam, spin: spin, tol: 15, options: FitOptions(slack: 1.0 / 30, mph: speedRange(wedge))))
            print("RESULT wedge struck \(phase) through a frame: \(String(format: "%.0f mph, %.1f deg, carry %.0f v %.0f", tr.mph, tr.deg, tr.carry, carry))")
            XCTAssertEqual(tr.carry, carry, accuracy: carry * 0.08, "struck \(phase) of the way through a frame")
        }
    }

    /// A generated clip filmed from behind: 150 mph at 12 degrees, starting 2 degrees right, carrying 234 yards.
    func testTracesAShotFilmedFromBehind() async throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "behind60", withExtension: "mp4", subdirectory: "Clips"))
        let reader = try await FrameReader(url: url)
        let first = try XCTUnwrap(reader.next())
        reader.cancel()
        let patch = first.gray.crop(x: 411 - 60, y: 1044 - 60, w: 120, h: 120)
        let fit = try XCTUnwrap(fitBall(patch.gray, x: 60, y: 60))
        let ball = Ball(x: fit.x + Double(patch.x), y: fit.y + Double(patch.y), r: fit.r)
        let got = try await followFlight(url: url, ball: ball, from: 0)
        let sighted = try XCTUnwrap(got)
        XCTAssertEqual(sighted.impact, 72.4 / 60, accuracy: 0.02)
        XCTAssertEqual(sighted.frame, 1.0 / 60, accuracy: 0.001)
        let cam = traceCamera(width: reader.info.width, height: reader.info.height, ball: ball, farX: 410.7, farY: 704.7)
        let driver = clubs[0]
        let samples = sighted.samples.map { Sample(t: $0.t - sighted.impact, blobs: $0.blobs) }
        let found = fitTrace(samples, camera: cam, spin: { assumedSpin(driver, $0) }, tol: max(8, 1280 * 0.008), options: FitOptions(slack: sighted.frame, mph: speedRange(driver)))
        print("RESULT behind60: ball \(ball), camera \(String(format: "%.2f m back, %.2f m up", cam.back, cam.up)), \(sighted.samples.count) frames after impact at \(String(format: "%.3f", sighted.impact)) s")
        let tr = try XCTUnwrap(found)
        print("RESULT behind60 trace: \(String(format: "%.0f mph, %.1f deg, side %.1f v aim %.1f, carry %.0f yd", tr.mph, tr.deg, tr.side, cam.aim, tr.carry)) from \(tr.seen) frames")
        XCTAssertEqual(cam.back, 3, accuracy: 0.4)
        XCTAssertEqual(tr.carry, 234, accuracy: 234 * 0.2)
        XCTAssertEqual(tr.side - cam.aim, 2, accuracy: 1.5)
        XCTAssertGreaterThanOrEqual(tr.seen, 20)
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
