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

/// Clubs in bag order. Woods, hybrids and long irons without a published tour
/// average are filled in between the ones that have one, as are the wedges
/// beyond the pitching wedge.
public let clubs: [Club] = [
    Club(id: 1, name: "Driver", mph: 167, deg: 10.9, rpm: 2686),
    Club(id: 101, name: "2 Wood", mph: 163, deg: 10.0, rpm: 3150),
    Club(id: 2, name: "3 Wood", mph: 158, deg: 9.2, rpm: 3655),
    Club(id: 102, name: "4 Wood", mph: 155, deg: 9.3, rpm: 4000),
    Club(id: 3, name: "5 Wood", mph: 152, deg: 9.4, rpm: 4350),
    Club(id: 103, name: "7 Wood", mph: 148, deg: 10.4, rpm: 4550),
    Club(id: 104, name: "9 Wood", mph: 144, deg: 11.4, rpm: 4800),
    Club(id: 111, name: "2 Hybrid", mph: 149, deg: 9.8, rpm: 4150),
    Club(id: 112, name: "3 Hybrid", mph: 146, deg: 10.2, rpm: 4437),
    Club(id: 113, name: "4 Hybrid", mph: 142, deg: 10.8, rpm: 4700),
    Club(id: 114, name: "5 Hybrid", mph: 138, deg: 11.6, rpm: 5000),
    Club(id: 115, name: "6 Hybrid", mph: 133, deg: 12.6, rpm: 5500),
    Club(id: 4, name: "Hybrid, other", mph: 146, deg: 10.2, rpm: 4437),
    Club(id: 35, name: "Driving Iron", mph: 146, deg: 10.0, rpm: 4300),
    Club(id: 122, name: "2 Iron", mph: 146, deg: 10.0, rpm: 4300),
    Club(id: 123, name: "3 Iron", mph: 142, deg: 10.4, rpm: 4630),
    Club(id: 5, name: "4 Iron", mph: 137, deg: 11.0, rpm: 4836),
    Club(id: 6, name: "5 Iron", mph: 132, deg: 12.1, rpm: 5361),
    Club(id: 7, name: "6 Iron", mph: 127, deg: 14.1, rpm: 6231),
    Club(id: 8, name: "7 Iron", mph: 120, deg: 16.3, rpm: 7097),
    Club(id: 9, name: "8 Iron", mph: 115, deg: 18.1, rpm: 7998),
    Club(id: 10, name: "9 Iron", mph: 109, deg: 20.4, rpm: 8647),
    Club(id: 11, name: "Pitching Wedge", mph: 102, deg: 24.2, rpm: 9304),
    Club(id: 131, name: "48° Wedge", mph: 98, deg: 25.5, rpm: 9600),
    Club(id: 44, name: "50° Wedge", mph: 93, deg: 27, rpm: 9900),
    Club(id: 132, name: "52° Wedge", mph: 90, deg: 28.5, rpm: 10100),
    Club(id: 42, name: "54° Wedge", mph: 86, deg: 30, rpm: 10300),
    Club(id: 133, name: "56° Wedge", mph: 83, deg: 31.5, rpm: 10400),
    Club(id: 45, name: "58° Wedge", mph: 79, deg: 33, rpm: 10500),
    Club(id: 134, name: "60° Wedge", mph: 76, deg: 34.5, rpm: 10600),
    Club(id: 135, name: "62° Wedge", mph: 73, deg: 36, rpm: 10650),
    Club(id: 136, name: "64° Wedge", mph: 70, deg: 37.5, rpm: 10700),
]

/// Ball speeds a golfer could plausibly produce with a club, mph: from under
/// half the tour average (a poor strike by a slow swinger) to a little over it.
public func speedRange(_ club: Club?) -> ClosedRange<Double> {
    guard let club else { return 40...190 }
    return (club.mph * 0.45).rounded()...(club.mph * 1.1).rounded()
}

/// Assumed backspin in rpm. With a club: that club's tour spin, scaled by ball
/// speed. Without one: the club whose tour launch angle is nearest.
public func assumedSpin(_ club: Club?, _ l: Launch) -> Double {
    // With no club chosen, guess from the clubs that have a published tour average.
    let published: Set<Int> = [1, 2, 3, 4, 123, 5, 6, 7, 8, 9, 10, 11]
    let row = club ?? clubs.filter { published.contains($0.id) }.min { abs($0.deg - l.deg) < abs($1.deg - l.deg) }!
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
