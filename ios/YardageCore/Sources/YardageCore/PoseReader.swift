// Body positions through a video, from Apple's Vision framework. Runs on the
// device; nothing is sent anywhere.

import AVFoundation
import Vision

/// Reads the body position about `rate` times a second between `from` and `to`
/// (seconds). Frames where no one is found are left out. Returns nil if `alive`
/// turns false part-way.
public func readPoses(url: URL, from: Double, to: Double, rate: Double = 60, progress: (Double) -> Void = { _ in }, alive: () -> Bool = { true }) async throws -> [PoseFrame]? {
    let reader = try await FrameReader(url: url, from: from)
    defer { reader.cancel() }
    let info = reader.info
    let request = VNDetectHumanBodyPoseRequest()
    var out: [PoseFrame] = []
    var due = from
    while let (t, buffer) = reader.nextBuffer() {
        if !alive() { return nil }
        if t > to { break }
        if t < due { continue }
        due = t + 1 / rate - 0.0005
        progress((t - from) / max(0.001, to - from))
        let handler = VNImageRequestHandler(cvPixelBuffer: buffer, orientation: info.orientation)
        try? handler.perform([request])
        guard let body = request.results?.first, let points = try? body.recognizedPoints(.all) else { continue }
        // Vision measures from the bottom-left corner, in fractions of the picture.
        func pt(_ name: VNHumanBodyPoseObservation.JointName) -> Pt {
            guard let p = points[name] else { return Pt(x: 0, y: 0, v: 0) }
            return Pt(x: p.location.x * Double(info.width), y: (1 - p.location.y) * Double(info.height), v: Double(p.confidence))
        }
        var p = Pose()
        p.nose = pt(.nose)
        p.lShoulder = pt(.leftShoulder); p.rShoulder = pt(.rightShoulder)
        p.lElbow = pt(.leftElbow); p.rElbow = pt(.rightElbow)
        p.lWrist = pt(.leftWrist); p.rWrist = pt(.rightWrist)
        p.lHip = pt(.leftHip); p.rHip = pt(.rightHip)
        p.lKnee = pt(.leftKnee); p.rKnee = pt(.rightKnee)
        p.lAnkle = pt(.leftAnkle); p.rAnkle = pt(.rightAnkle)
        out.append(PoseFrame(t: t, p: p))
    }
    return out
}
