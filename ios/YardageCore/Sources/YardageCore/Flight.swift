// Ball flight from launch conditions: a drag-and-lift model for estimating carry
// from ball speed and launch angle. A camera can't see spin, so spin is assumed
// from the club. The constants were fitted so that tour-average launch
// conditions come out within about 2 yards of their tour-average carry. Still
// air, level ground, sea level. The same model as the web app's lib/flight.ts.

import Foundation

public struct Launch: Equatable {
    public var mph: Double  // ball speed
    public var deg: Double  // launch angle above the ground

    public init(mph: Double, deg: Double) {
        self.mph = mph
        self.deg = deg
    }
}

public struct Flight {
    public var carry: Double  // yards
    public var apex: Double  // feet
    public var time: Double  // seconds in the air
    public var spin: Double  // rpm assumed
}

public struct Club: Identifiable, Hashable {
    public let id: Int
    public let name: String
    let mph: Double  // tour-average ball speed
    let deg: Double  // tour-average launch
    let rpm: Double  // tour-average spin
}

/// Tour averages per club. The wedge rows beyond the pitching wedge are assumptions.
public let clubs: [Club] = [
    Club(id: 1, name: "Driver", mph: 167, deg: 10.9, rpm: 2686),
    Club(id: 2, name: "3 Wood", mph: 158, deg: 9.2, rpm: 3655),
    Club(id: 3, name: "5 Wood", mph: 152, deg: 9.4, rpm: 4350),
    Club(id: 4, name: "Hybrid", mph: 146, deg: 10.2, rpm: 4437),
    Club(id: 5, name: "4 Iron", mph: 137, deg: 11.0, rpm: 4836),
    Club(id: 6, name: "5 Iron", mph: 132, deg: 12.1, rpm: 5361),
    Club(id: 7, name: "6 Iron", mph: 127, deg: 14.1, rpm: 6231),
    Club(id: 8, name: "7 Iron", mph: 120, deg: 16.3, rpm: 7097),
    Club(id: 9, name: "8 Iron", mph: 115, deg: 18.1, rpm: 7998),
    Club(id: 10, name: "9 Iron", mph: 109, deg: 20.4, rpm: 8647),
    Club(id: 11, name: "Pitching Wedge", mph: 102, deg: 24.2, rpm: 9304),
    Club(id: 44, name: "50° Wedge", mph: 93, deg: 27, rpm: 9900),
    Club(id: 42, name: "54° Wedge", mph: 86, deg: 30, rpm: 10300),
    Club(id: 45, name: "58° Wedge", mph: 79, deg: 33, rpm: 10500),
]

/// Assumed backspin in rpm. With a club: that club's tour spin, scaled by ball
/// speed. Without one: the club whose tour launch angle is nearest.
public func assumedSpin(_ club: Club?, _ l: Launch) -> Double {
    let row = club ?? clubs.min { abs($0.deg - l.deg) < abs($1.deg - l.deg) }!
    let rpm = row.rpm * (club == nil ? 1 : l.mph / row.mph)
    return (min(12000, max(1200, rpm)) / 50).rounded() * 50
}

public func fly(_ l: Launch, rpm: Double) -> Flight {
    let R = 0.021335, M = 0.04593, rho = 1.225, G = 9.81
    let area = Double.pi * R * R
    let v0 = l.mph * 0.44704
    let a = l.deg * Double.pi / 180
    var vx = v0 * cos(a), vy = v0 * sin(a)
    var x = 0.0, y = 0.0, t = 0.0, apex = 0.0
    var w = rpm * 2 * Double.pi / 60
    let dt = 0.005
    while t < 20 && v0 > 0 {
        let s = hypot(vx, vy)
        let spin = w * R / s
        let cd = 0.135 + 0.29 * spin
        let cl = 0.205 * spin / (0.106 + spin)
        let k = 0.5 * rho * area * s / M
        // Each velocity is updated in turn, as the web model does.
        vx += -k * (cd * vx + cl * vy) * dt
        vy += (-G + k * (cl * vx - cd * vy)) * dt
        x += vx * dt
        y += vy * dt
        w *= exp(-dt / 25)
        t += dt
        if y <= 0 { break }
        apex = max(apex, y)
    }
    return Flight(carry: x * 1.0936133, apex: apex * 1.0936133 * 3, time: t, spin: rpm)
}

/// Carry for a measured launch, with spin assumed from the club.
public func estimate(_ club: Club?, _ l: Launch) -> Flight {
    fly(l, rpm: assumedSpin(club, l))
}

/// A plain reading of one measured shot against what's usual for the club.
public func reading(_ club: Club?, _ l: Launch) -> [String] {
    guard let club else { return ["Choose the club to compare this shot with what's usual for it."] }
    var out: [String] = []
    let est = estimate(club, l)
    out.append("Ball speed is \(Int((l.mph / club.mph * 100).rounded()))% of the tour average with this club (\(Int(club.mph)) mph). Club golfers are roughly around 80%.")
    let lo = Int((club.deg - 3.5).rounded()), hi = Int((club.deg + 5).rounded())
    let deg = String(format: "%.1f", l.deg)
    let tour = String(format: "%.1f", club.deg)
    if l.deg < Double(lo) {
        out.append("Launched low: \(deg)° against a usual \(lo) to \(hi)°. That tends to come from contact low on the face (a thin strike) or hands well ahead of the ball taking loft off.")
    } else if l.deg > Double(hi) {
        out.append("Launched high: \(deg)° against a usual \(lo) to \(hi)°. That tends to come from adding loft at impact (hands behind the ball, scooping) or, off a tee, contact high on the face.")
    } else {
        out.append("Launch angle is in the usual window for this club (\(lo) to \(hi)°).")
    }
    if l.deg < Double(lo) || l.deg > Double(hi) {
        let other = fly(Launch(mph: l.mph, deg: club.deg), rpm: est.spin).carry
        let gain = Int((other - est.carry).rounded())
        if abs(gain) >= 4 {
            out.append("At the same speed, a \(tour)° launch would carry about \(Int(other.rounded())) yd, \(abs(gain)) yd \(gain > 0 ? "further" : "shorter").")
        }
    }
    return out
}
