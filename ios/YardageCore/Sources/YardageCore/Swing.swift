// Swing analysis from body positions. A pose model gives the joints in each
// frame; everything here is geometry on those points: finding the takeaway,
// top, impact and finish, measuring a handful of things a coach would look at,
// and turning them into findings. One camera gives a flat picture, so anything
// towards or away from the camera can't be seen. The same rules as the web
// app's lib/swing.ts.

import Foundation

public struct Pt {
    public var x: Double  // pixels
    public var y: Double  // pixels, down the picture
    public var v: Double  // 0 to 1: how sure the model is

    public init(x: Double, y: Double, v: Double = 1) {
        self.x = x
        self.y = y
        self.v = v
    }
}

public struct Pose {
    public var nose = Pt(x: 0, y: 0, v: 0)
    public var lShoulder = Pt(x: 0, y: 0, v: 0), rShoulder = Pt(x: 0, y: 0, v: 0)
    public var lElbow = Pt(x: 0, y: 0, v: 0), rElbow = Pt(x: 0, y: 0, v: 0)
    public var lWrist = Pt(x: 0, y: 0, v: 0), rWrist = Pt(x: 0, y: 0, v: 0)
    public var lHip = Pt(x: 0, y: 0, v: 0), rHip = Pt(x: 0, y: 0, v: 0)
    public var lKnee = Pt(x: 0, y: 0, v: 0), rKnee = Pt(x: 0, y: 0, v: 0)
    public var lAnkle = Pt(x: 0, y: 0, v: 0), rAnkle = Pt(x: 0, y: 0, v: 0)

    public init() {}

    /// Pairs of joints to join when drawing the body.
    public var bones: [(Pt, Pt)] {
        [
            (lShoulder, rShoulder), (lShoulder, lElbow), (lElbow, lWrist), (rShoulder, rElbow), (rElbow, rWrist),
            (lShoulder, lHip), (rShoulder, rHip), (lHip, rHip), (lHip, lKnee), (lKnee, lAnkle), (rHip, rKnee), (rKnee, rAnkle),
        ]
    }
}

public struct PoseFrame {
    public var t: Double  // seconds
    public var p: Pose

    public init(t: Double, p: Pose) {
        self.t = t
        self.p = p
    }
}

public enum SwingView: String, CaseIterable {
    case faceOn = "Face on"
    case downTheLine = "Down the line"
}

public struct Finding: Identifiable {
    public var id: String { title }
    public var title: String
    public var detail: String
    public var tip: String
    public var major: Bool
}

public struct Phases {
    public var address: Int
    public var top: Int
    public var impact: Int
    public var finish: Int
}

public struct SwingReport {
    public var phases: Phases  // frame indexes
    public var facts: [(String, String)]
    public var findings: [Finding]
    public var good: [String]
}

public enum SwingError: Error, LocalizedError {
    case tooShort
    case hidden
    case noSwing

    public var errorDescription: String? {
        switch self {
        case .tooShort: return "There isn't enough of the swing in this clip."
        case .hidden: return "Couldn't see your whole body through the swing. Film from further back, with head, hands and feet in the picture."
        case .noSwing: return "Couldn't find a full swing in this clip. It needs to start before the takeaway, with your hands in view at the top."
        }
    }
}

private typealias XY = (x: Double, y: Double)
/// Halfway between two joints; when the model lost one of them, the other alone.
private func mid(_ a: Pt, _ b: Pt) -> XY {
    if a.v < 0.1 && b.v >= 0.1 { return (b.x, b.y) }
    if b.v < 0.1 && a.v >= 0.1 { return (a.x, a.y) }
    return ((a.x + b.x) / 2, (a.y + b.y) / 2)
}
private func dist(_ a: XY, _ b: XY) -> Double { hypot(a.x - b.x, a.y - b.y) }
private func median(_ v: [Double]) -> Double { v.sorted()[v.count / 2] }
private func degrees(_ r: Double) -> Double { r * 180 / Double.pi }

/// Angle at joint b between a and c, in degrees. 180 is a straight limb.
private func joint(_ a: Pt, _ b: Pt, _ c: Pt) -> Double {
    let ux = a.x - b.x, uy = a.y - b.y, vx = c.x - b.x, vy = c.y - b.y
    let d = hypot(ux, uy) * hypot(vx, vy)
    return degrees(acos(max(-1, min(1, (ux * vx + uy * vy) / (d == 0 ? 1 : d)))))
}

/// Lean of the trunk (hips to shoulders) from upright, degrees; positive leans towards +x.
private func lean(_ p: Pose) -> Double {
    let h = mid(p.lHip, p.rHip), s = mid(p.lShoulder, p.rShoulder)
    return degrees(atan2(s.x - h.x, h.y - s.y))
}

/// Finds the swing in a run of frames from the height of the hands: low at
/// address, high at the top, low again at impact, high in the follow-through.
/// `impactAt` (seconds) pins impact when something else already knows it.
public func findPhases(_ frames: [PoseFrame], impactAt: Double? = nil) throws -> Phases {
    let n = frames.count
    if n < 12 { throw SwingError.tooShort }
    // From behind the hands, the far side of the body is hidden: one of each pair is enough.
    let seen = frames.filter {
        max($0.p.lShoulder.v, $0.p.rShoulder.v) > 0.5 && max($0.p.lWrist.v, $0.p.rWrist.v) > 0.5 && max($0.p.lHip.v, $0.p.rHip.v) > 0.5
    }.count
    if Double(seen) < Double(n) * 0.6 { throw SwingError.hidden }

    // The hands are together on the club, so one wrist stands for both: the one
    // the model saw better through the clip. Averaging the two makes the hands
    // seem to jump when a hidden wrist comes into view.
    let useLeft = frames.reduce(0) { $0 + $1.p.lWrist.v } >= frames.reduce(0) { $0 + $1.p.rWrist.v }
    let raw: [XY] = frames.map { useLeft ? ($0.p.lWrist.x, $0.p.lWrist.y) : ($0.p.rWrist.x, $0.p.rWrist.y) }
    let hands: [XY] = raw.indices.map { i in
        let w = raw[max(0, i - 1)...min(n - 1, i + 1)]
        return (median(w.map { $0.x }), median(w.map { $0.y }))
    }
    let size = median(frames.map { dist(mid($0.p.lShoulder, $0.p.rShoulder), mid($0.p.lHip, $0.p.rHip)) })  // trunk length

    var impact = 0
    if let impactAt {
        for i in 0..<n where abs(frames[i].t - impactAt) < abs(frames[impact].t - impactAt) { impact = i }
    } else {
        // Impact is the low point of the hands that has high hands on both sides
        // of it: the top of the backswing before, the follow-through after.
        var before = [Double](repeating: 0, count: n), after = [Double](repeating: 0, count: n)
        var m = Double.infinity
        for i in 0..<n { m = min(m, hands[i].y); before[i] = m }
        m = Double.infinity
        for i in stride(from: n - 1, through: 0, by: -1) { m = min(m, hands[i].y); after[i] = m }
        var depth = -Double.infinity
        for i in 1..<(n - 1) {
            let d = min(hands[i].y - before[i], hands[i].y - after[i])
            if d > depth { depth = d; impact = i }
        }
    }

    var top = max(0, impact - 1)
    for i in stride(from: impact - 1, through: 0, by: -1) where hands[i].y < hands[top].y { top = i }
    if top < 3 || hands[impact].y - hands[top].y < size * 0.5 { throw SwingError.noSwing }

    // Address: where the hands sat, low, before going back.
    let lead = hands[0...top]
    let low = lead.map { $0.y }.max()!
    let still = lead.filter { $0.y > low - size * 0.25 }
    let home: XY = (median(still.map { $0.x }), median(still.map { $0.y }))
    var address = 0
    for i in stride(from: top, through: 0, by: -1) where dist(hands[i], home) < size * 0.07 {
        address = i
        break
    }

    var finish = min(n - 1, impact + 1)
    var i = impact + 1
    while i < n && frames[i].t - frames[impact].t < (frames[impact].t - frames[address].t) * 1.5 {
        if hands[i].y < hands[finish].y { finish = i }
        i += 1
    }
    return Phases(address: address, top: top, impact: impact, finish: finish)
}

private func pct(_ v: Double) -> String { "\(Int((abs(v) * 100).rounded()))%" }
private func f0(_ v: Double) -> String { String(format: "%.0f", v) }
private func f1(_ v: Double) -> String { String(format: "%.1f", v) }

/// Measures a swing and says what stands out. `timed` is false when the clip's
/// real speed isn't known: the tempo ratio still holds, but seconds are left out.
public func analyzeSwing(_ frames: [PoseFrame], view: SwingView, leftHanded: Bool, impactAt: Double? = nil, timed: Bool = true) throws -> SwingReport {
    let phases = try findPhases(frames, impactAt: impactAt)
    let A = frames[phases.address], T = frames[phases.top], I = frames[phases.impact]
    let size = dist(mid(A.p.lShoulder, A.p.rShoulder), mid(A.p.lHip, A.p.rHip))
    var facts: [(String, String)] = []
    var findings: [Finding] = []
    var good: [String] = []
    func add(_ major: Bool, _ title: String, _ detail: String, _ tip: String) {
        findings.append(Finding(title: title, detail: detail, tip: tip, major: major))
    }

    // Tempo
    let back = T.t - A.t, down = I.t - T.t
    if down > 0 && back > 0 {
        let ratio = back / down
        facts.append(("Tempo", "\(f1(ratio)) : 1"))
        if timed {
            facts.append(("Backswing", String(format: "%.2f s", back)))
            facts.append(("Downswing", String(format: "%.2f s", down)))
        }
        if ratio < 2.2 {
            add(false, "Quick backswing", "Your backswing takes \(f1(ratio)) times as long as your downswing; most good swings are close to 3 to 1.", "Count \"one, two, three\" going back and \"one\" coming down, and let the club finish the backswing before you start down.")
        } else if ratio > 3.9 {
            add(false, "Slow backswing or rushed downswing", "Your backswing takes \(f1(ratio)) times as long as your downswing; most good swings are close to 3 to 1.", "Keep the backswing moving without a pause, and start down smoothly from the ground up rather than snatching from the top.")
        } else {
            good.append("Tempo is \(f1(ratio)) to 1, close to the 3 to 1 most good swings have.")
        }
    }

    let rise = (A.p.nose.y - I.p.nose.y) / size  // + is up

    switch view {
    case .faceOn:
        let g: Double = leftHanded ? -1 : 1  // towards the target, across the picture
        func hipX(_ p: Pose) -> Double { mid(p.lHip, p.rHip).x }

        let headBack = (T.p.nose.x - A.p.nose.x) * g / size
        facts.append(("Head at the top", abs(headBack) < 0.05 ? "steady" : "\(pct(headBack)) of trunk \(headBack < 0 ? "away from" : "towards") target"))
        if headBack < -0.3 {
            add(true, "Head sways off the ball", "Your head moves \(pct(headBack)) of your trunk length away from the target in the backswing.", "Turn around your spine instead of sliding: feel your trail hip turn behind you while your head stays over the ball.")
        } else {
            good.append("Your head stays centred going back.")
        }

        let hipBack = (hipX(T.p) - hipX(A.p)) * g / size
        let hipThrough = (hipX(I.p) - hipX(A.p)) * g / size
        facts.append(("Hips at impact", "\(pct(hipThrough)) of trunk \(hipThrough >= 0 ? "towards" : "away from") target"))
        if hipBack < -0.18 {
            add(true, "Hip sway", "Your hips slide \(pct(hipBack)) of your trunk length away from the target going back, instead of turning.", "Practise with your trail foot's outside edge against something solid, and turn the trail hip back rather than out.")
        }
        if hipThrough < 0.03 {
            add(true, "No shift to the lead side", "At impact your hips are no nearer the target than they were at address, so your weight is staying back.", "Start the downswing by pressing into your lead foot before your arms move; finish with your belt buckle facing the target.")
        } else if hipBack >= -0.18 {
            good.append("Your hips turn going back and move towards the target coming down.")
        }

        let tilt = lean(T.p) * g
        facts.append(("Upper body at the top", "\(f0(abs(tilt)))° \(tilt > 0 ? "towards" : "away from") target"))
        if tilt > 6 {
            add(true, "Reverse spine angle", "At the top your upper body leans \(f0(tilt))° towards the target.", "Feel your lead shoulder turn down and behind the ball, with your spine tilted slightly away from the target at the top.")
        }

        let arm = leftHanded ? joint(T.p.rShoulder, T.p.rElbow, T.p.rWrist) : joint(T.p.lShoulder, T.p.lElbow, T.p.lWrist)
        facts.append(("Lead arm at the top", "\(f0(arm))°"))
        if arm < 145 {
            add(false, "Lead arm bends at the top", "Your lead arm is bent to about \(f0(arm))° at the top (straight is 180°).", "Shorten the backswing to where the lead arm stays long; width matters more than length.")
        } else {
            good.append("Your lead arm stays long at the top.")
        }

    case .downTheLine:
        let b: Double = leftHanded ? -1 : 1  // towards the ball, across the picture
        let posture = lean(A.p) * b, atImpact = lean(I.p) * b
        facts.append(("Forward bend at address", "\(f0(posture))°"))
        facts.append(("Forward bend at impact", "\(f0(atImpact))°"))
        if posture < 22 {
            add(false, "Standing tall at address", "You bend forward \(f0(posture))° from the hips at address; 30 to 45° is usual.", "Push your hips back as if closing a door behind you until your arms hang freely under your shoulders.")
        } else if posture > 52 {
            add(false, "Bent over at address", "You bend forward \(f0(posture))° from the hips at address; 30 to 45° is usual.", "Stand a little taller with your weight over the middle of your feet.")
        } else {
            good.append("Your posture at address is in the usual range.")
        }

        let lost = posture - atImpact
        let thrust = (mid(I.p.lHip, I.p.rHip).x - mid(A.p.lHip, A.p.rHip).x) * b / size
        facts.append(("Hips towards the ball at impact", pct(max(0, thrust)) + " of trunk"))
        if thrust > 0.2 {
            add(true, "Early extension", "Your hips look to move \(pct(thrust)) of your trunk length towards the ball by impact\(lost > 8 ? ", and you lose \(f0(lost))° of forward bend" : "").", "Rehearse swings with your backside brushing a chair or wall behind you, and keep it there through impact.")
        } else if lost > 12 {
            add(true, "Losing posture", "You stand up \(f0(lost))° between address and impact.", "Keep your chest pointing at the ball through the strike; feel your lead hip clear behind you rather than towards the ball.")
        } else {
            good.append("You hold your posture into impact.")
        }

        let knee = min(joint(A.p.lHip, A.p.lKnee, A.p.lAnkle), joint(A.p.rHip, A.p.rKnee, A.p.rAnkle))
        facts.append(("Knee flex at address", "\(f0(knee))°"))
        if knee > 174 {
            add(false, "Straight legs at address", "Your knees are almost locked at address.", "Soften your knees just enough that you could jump from there.")
        }
    }

    facts.append(("Head at impact", abs(rise) < 0.06 ? "level" : "\(pct(rise)) of trunk \(rise > 0 ? "higher" : "lower")"))
    if rise > 0.14 {
        add(true, "Standing up through the ball", "Your head is \(pct(rise)) of your trunk length higher at impact than at address.", "Keep your eyes on the back of the ball until it has gone, and feel your chest stay down.")
    } else if rise < -0.18 {
        add(false, "Dipping into the ball", "Your head drops \(pct(rise)) of your trunk length by impact.", "Keep your knee flex constant in the backswing; a tee held in the teeth pointing at the ball shows the dip.")
    } else {
        good.append("Your head height stays level into impact.")
    }

    findings.sort { $0.major && !$1.major }
    return SwingReport(phases: phases, facts: facts, findings: findings, good: good)
}
