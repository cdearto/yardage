import AVFoundation
import SwiftUI
import YardageCore

/// One filmed shot: the clip, the marked ball, and what was measured from it.
@MainActor
final class Shot: ObservableObject {
    let url: URL
    @Published var info: VideoInfo?
    @Published var time = 0.0
    @Published var image: CGImage?
    @Published var ball: Ball?
    @Published var fitNote: String?
    @Published var club: Club? = clubs.first { $0.name == "7 Iron" }
    @Published var working: String?
    @Published var failure: String?
    @Published var followed: Followed?
    @Published var lines: [(CGPoint, CGPoint)] = []
    @Published var leftHanded = false
    @Published var swing: SwingReport?
    @Published var swingShots: [(String, CGImage, Pose)] = []
    @Published var swingFailure: String?

    private let generator: AVAssetImageGenerator
    private var job: Task<Void, Never>?

    init(url: URL) {
        self.url = url
        generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
    }

    func load() async {
        do {
            let reader = try await FrameReader(url: url)
            reader.cancel()
            info = reader.info
            await show(0)
        } catch {
            failure = "Couldn't read this video."
        }
    }

    private func frame(at t: Double) async -> CGImage? {
        try? await generator.image(at: CMTime(seconds: t, preferredTimescale: 6000)).image
    }

    func show(_ t: Double) async {
        guard let info else { return }
        time = min(max(0, t), max(0, info.duration - 0.02))
        if let shown = await frame(at: time) { image = shown }
    }

    /// One frame of the file, in seconds.
    var step: Double { 1 / max(1, info?.fps ?? 30) }

    /// Marks the ball at a point in video pixels.
    func mark(x: Double, y: Double) async {
        guard let info, working == nil else { return }
        followed = nil
        swing = nil
        failure = nil
        var found: Ball?
        if let reader = try? await FrameReader(url: url, from: time), let first = reader.next() {
            reader.cancel()
            let span = min(240, max(80, Int(Double(info.width) * 0.12)))
            let patch = first.gray.crop(x: Int(x) - span / 2, y: Int(y) - span / 2, w: span, h: span)
            if let fit = fitBall(patch.gray, x: x - Double(patch.x), y: y - Double(patch.y)) {
                found = Ball(x: fit.x + Double(patch.x), y: fit.y + Double(patch.y), r: fit.r)
            }
        }
        ball = found ?? Ball(x: x, y: y, r: max(4, Double(info.width) * 0.007))
        fitNote = found == nil ? "Couldn't outline the ball there. Tap it again, or size the circle to fit it." : nil
    }

    func track() {
        guard let ball, working == nil else { return }
        let url = url, from = time
        working = "Following the ball…"
        failure = nil
        swing = nil
        job = Task {
            do {
                if let got = try await followBall(url: url, ball: ball, from: from, alive: { !Task.isCancelled }) {
                    followed = got
                    await show(got.track.points.last?.t ?? time)
                }
            } catch {
                failure = (error as? LocalizedError)?.errorDescription ?? "Couldn't read this video."
            }
            working = nil
        }
    }

    /// Ball speed and launch angle; the ball's own size gives the scale.
    var launch: Launch? {
        guard let followed, let ball else { return nil }
        let pxPerM = ball.r * 2 / ballMetres
        let mph = hypot(followed.track.vx, followed.track.vy) / pxPerM * 2.2369363
        return Launch(mph: mph, deg: atan2(-followed.track.vy, abs(followed.track.vx)) * 180 / Double.pi)
    }

    func readSwing() {
        guard let followed, working == nil else { return }
        let url = url, left = leftHanded, impact = followed.impact
        working = "Reading your swing…"
        swingFailure = nil
        job = Task {
            do {
                let poses = try await readPoses(url: url, from: max(0, impact - 3.5), to: impact + 2, alive: { !Task.isCancelled })
                if let frames = poses {
                    let report = try analyzeSwing(frames, view: .faceOn, leftHanded: left, impactAt: impact)
                    var shots: [(String, CGImage, Pose)] = []
                    for (label, index) in [("Address", report.phases.address), ("Top", report.phases.top), ("Impact", report.phases.impact), ("Finish", report.phases.finish)] {
                        if let picture = await frame(at: frames[index].t) { shots.append((label, picture, frames[index].p)) }
                    }
                    swing = report
                    swingShots = shots
                }
            } catch {
                swingFailure = (error as? LocalizedError)?.errorDescription ?? "Couldn't read this swing."
            }
            working = nil
        }
    }

    func cancel() {
        job?.cancel()
    }
}
