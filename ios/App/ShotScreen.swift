import AVFoundation
import SwiftUI
import YardageCore

/// Mark the ball, track it, and read the numbers and the swing.
struct ShotScreen: View {
    @StateObject private var shot: Shot
    @State private var drawing = false
    @State private var draft: (CGPoint, CGPoint)?

    init(url: URL) {
        _shot = StateObject(wrappedValue: Shot(url: url))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                picture
                scrubber
                if shot.followed == nil && shot.sighted == nil { marking }
                if let message = shot.working { ProgressView(message) }
                if let message = shot.failure { Text(message).foregroundStyle(.red) }
                if let launch = shot.launch { results(launch) }
                if shot.sighted != nil { traced }
            }
            .padding()
        }
        .navigationTitle("Your shot")
        .task { await shot.load() }
        .onDisappear { shot.cancel() }
    }

    // MARK: the frame, with the ball, its path and any lines drawn over it

    @ViewBuilder private var picture: some View {
        if let image = shot.image, let info = shot.info {
            Image(decorative: image, scale: 1)
                .resizable()
                .aspectRatio(contentMode: .fit)
                .overlay { if shot.playing { PlayerView(player: shot.player) } }
                .overlay {
                    GeometryReader { geo in
                        let k = Double(geo.size.width) / Double(info.width)  // screen points per video pixel
                        Canvas { ctx, _ in
                            let pink = Color(red: 1, green: 0.23, blue: 0.42)
                            func ring(_ x: Double, _ y: Double, _ r: Double, _ color: Color) {
                                let rr = max(3, r * k)
                                ctx.stroke(Path(ellipseIn: CGRect(x: x * k - rr, y: y * k - rr, width: rr * 2, height: rr * 2)), with: .color(color), lineWidth: 1.5)
                            }
                            if let ball = shot.ball {
                                if let track = shot.followed?.track, let end = track.points.last {
                                    var path = Path()
                                    path.move(to: CGPoint(x: ball.x * k, y: ball.y * k))
                                    path.addLine(to: CGPoint(x: end.x * k, y: end.y * k))
                                    ctx.stroke(path, with: .color(.black.opacity(0.5)), lineWidth: 4)
                                    ctx.stroke(path, with: .color(pink), lineWidth: 2)
                                    for p in track.points { ring(p.x, p.y, ball.r, .white) }
                                }
                                if shot.trace == nil { ring(ball.x, ball.y, ball.r, pink) }
                            }
                            if let far = shot.far, shot.trace == nil {
                                let fx = Double(far.x) * k, fy = Double(far.y) * k
                                var cross = Path()
                                cross.move(to: CGPoint(x: fx - 12, y: fy))
                                cross.addLine(to: CGPoint(x: fx + 12, y: fy))
                                cross.move(to: CGPoint(x: fx, y: fy - 12))
                                cross.addLine(to: CGPoint(x: fx, y: fy + 12))
                                cross.addEllipse(in: CGRect(x: fx - 6, y: fy - 6, width: 12, height: 12))
                                ctx.stroke(cross, with: .color(.yellow), lineWidth: 1.5)
                            }
                            if let trace = shot.trace {
                                // The line so far, and the yards counted up beside its tip.
                                let shown = shot.flightT.map { now in trace.points.filter { $0.t <= now } } ?? trace.points
                                if let tip = shown.last {
                                    var path = Path()
                                    path.addLines(shown.map { CGPoint(x: $0.x * k, y: $0.y * k) })
                                    let red = Color(red: 1, green: 0.18, blue: 0.33)
                                    let style = StrokeStyle(lineWidth: 6, lineCap: .round, lineJoin: .round)
                                    ctx.stroke(path, with: .color(red.opacity(0.35)), style: style)
                                    ctx.stroke(path, with: .color(red), style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                                    let width = Double(geo.size.width), height = Double(geo.size.height)
                                    let tx = min(width - 70, max(8, tip.x * k + 14))
                                    let ty = min(height - 20, max(44, tip.y * k))
                                    ctx.draw(
                                        Text("YDS").font(.caption2.bold()).foregroundColor(.white.opacity(0.85)),
                                        at: CGPoint(x: tx, y: ty - 30), anchor: .leading)
                                    ctx.draw(
                                        Text("\(Int(tip.yd.rounded()))").font(.system(size: 30, weight: .heavy)).foregroundColor(.white),
                                        at: CGPoint(x: tx, y: ty - 8), anchor: .leading)
                                }
                            }
                            for (a, b) in shot.lines + (draft.map { [$0] } ?? []) {
                                let ax = Double(a.x) * k, ay = Double(a.y) * k, bx = Double(b.x) * k, by = Double(b.y) * k
                                var path = Path()
                                path.move(to: CGPoint(x: ax, y: ay))
                                path.addLine(to: CGPoint(x: bx, y: by))
                                ctx.stroke(path, with: .color(.black.opacity(0.55)), lineWidth: 4)
                                ctx.stroke(path, with: .color(.yellow), lineWidth: 2)
                                // Angle from level, 0 to 90 degrees.
                                let tilt = atan2(abs(by - ay), abs(bx - ax)) * 180 / Double.pi
                                ctx.draw(
                                    Text("\(Int(tilt.rounded()))°").font(.caption.bold()).foregroundColor(.yellow),
                                    at: CGPoint(x: (ax + bx) / 2, y: (ay + by) / 2 - 12))
                            }
                        }
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture(minimumDistance: 0)
                                .onChanged { g in
                                    guard drawing else { return }
                                    draft = (
                                        CGPoint(x: Double(g.startLocation.x) / k, y: Double(g.startLocation.y) / k),
                                        CGPoint(x: Double(g.location.x) / k, y: Double(g.location.y) / k))
                                }
                                .onEnded { g in
                                    let moved = Double(hypot(g.translation.width, g.translation.height))
                                    if drawing {
                                        if let line = draft, moved > 12 { shot.lines.append(line) }
                                        draft = nil
                                    } else if moved < 10 && shot.followed == nil && shot.sighted == nil {
                                        let x = Double(g.location.x) / k, y = Double(g.location.y) / k
                                        Task { await shot.mark(x: x, y: y) }
                                    }
                                }
                        )
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 10))
        } else {
            ProgressView().frame(maxWidth: .infinity, minHeight: 200)
        }
    }

    private var scrubber: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Button("‹") { Task { await shot.show(shot.time - shot.step) } }
                Slider(
                    value: Binding(get: { shot.time }, set: { t in Task { await shot.show(t) } }),
                    in: 0...max(0.05, shot.info?.duration ?? 1))
                Button("›") { Task { await shot.show(shot.time + shot.step) } }
            }
            .buttonStyle(.bordered)
            .disabled(shot.working != nil)
            HStack {
                Toggle("Draw lines", isOn: $drawing).toggleStyle(.button)
                if !shot.lines.isEmpty {
                    Button("Undo") { shot.lines.removeLast() }
                    Button("Clear") { shot.lines.removeAll() }
                }
            }
            if drawing {
                Text("Drag on the picture. Lines stay put as you move through the video, and each shows its angle from level.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }

    // MARK: marking the ball

    @ViewBuilder private var marking: some View {
        Picker("Filmed from", selection: $shot.behind) {
            Text("The side").tag(false)
            Text("Behind").tag(true)
        }
        .pickerStyle(.segmented)
        .onChange(of: shot.behind) { shot.far = nil }
        Text(shot.behind
            ? "From behind you get a shot tracer: the ball's flight drawn over the video, with the yards."
            : "From the side you get ball speed and launch angle, measured.")
            .font(.footnote)
            .foregroundStyle(.secondary)
        if let ball = shot.ball {
            HStack(alignment: .top, spacing: 12) {
                closeUp(ball)
                VStack(alignment: .leading, spacing: 8) {
                    Text(shot.fitNote ?? "The circle should sit on the edge of the ball. Its size sets the scale, so a snug fit matters.")
                        .font(.footnote)
                    HStack {
                        Button("−") { shot.ball?.r = max(2, ball.r * 0.95) }
                        Text("Circle size").font(.caption)
                        Button("+") { shot.ball?.r = ball.r * 1.05 }
                    }
                    .buttonStyle(.bordered)
                }
            }
            Picker("Club", selection: $shot.club) {
                Text("Not sure").tag(Club?.none)
                ForEach(clubs) { club in Text(club.name).tag(Club?.some(club)) }
            }
            if shot.behind {
                if shot.far == nil {
                    Text("Now tap where you aimed, on the ground far away: the flag, or the far end of the fairway.")
                } else {
                    Button("Move the aim point") { shot.far = nil }.buttonStyle(.bordered)
                }
                Button("Trace this shot") { shot.traceShot() }
                    .buttonStyle(.borderedProminent)
                    .disabled(shot.working != nil || shot.far == nil)
            } else {
                Button("Track this shot") { shot.track() }
                    .buttonStyle(.borderedProminent)
                    .disabled(shot.working != nil)
            }
        } else {
            Text("Move to a moment before the swing with the ball at rest, then tap the ball.")
        }
    }

    /// The marked ball, enlarged, so the circle can be checked.
    @ViewBuilder private func closeUp(_ ball: Ball) -> some View {
        let span = ball.r * 6
        if let crop = shot.image?.cropping(to: CGRect(x: ball.x - span / 2, y: ball.y - span / 2, width: span, height: span)) {
            Image(decorative: crop, scale: 1)
                .resizable()
                .interpolation(.none)
                .frame(width: 120, height: 120)
                .overlay(Circle().stroke(Color(red: 1, green: 0.23, blue: 0.42), lineWidth: 2).frame(width: 40, height: 40))
                .clipShape(RoundedRectangle(cornerRadius: 8))
        }
    }

    // MARK: results

    /// What a shot filmed from behind gave: the tracer's numbers and its playback.
    @ViewBuilder private var traced: some View {
        if let trace = shot.trace, let cam = shot.traceCamera {
            let off = trace.side - cam.aim
            Button(shot.playing ? "Stop" : "Play the tracer") {
                if shot.playing { shot.stopTracer() } else { shot.playTracer() }
            }
            .buttonStyle(.borderedProminent)
            .disabled(shot.working != nil)
            Grid(alignment: .leading, horizontalSpacing: 24, verticalSpacing: 8) {
                GridRow {
                    stat("Carry, estimated", "\(Int(trace.carry.rounded())) yd")
                    stat("Ball speed, estimated", "\(Int(trace.mph.rounded())) mph")
                }
                GridRow {
                    stat("Launch", "\(Int(trace.deg.rounded()))°")
                    stat("Started", abs(off) < 0.75 ? "On line" : "\(Int(abs(off).rounded()))° \(off > 0 ? "right" : "left")")
                }
            }
            Picker("Club", selection: $shot.club) {
                Text("Not sure").tag(Club?.none)
                ForEach(clubs) { club in Text(club.name).tag(Club?.some(club)) }
            }
            .onChange(of: shot.club) { shot.refit() }
            .disabled(shot.working != nil || shot.playing)
            Text("The ball was found in \(trace.seen) frames, and the line is the flight that fits them, carried on to where it would land in still air on level ground. The phone was worked out to be \(String(format: "%.1f", cam.back)) m behind the ball and \(String(format: "%.1f", cam.up)) m up, from the ball's size and your aim point; if that's well off, so are these numbers. Expect the carry to be within about a fifth. It assumes the main 1x camera and the chosen club's usual spin, and shows no curve.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        Button("Mark it again") { shot.remark() }
            .buttonStyle(.bordered)
            .disabled(shot.working != nil)

        if shot.trace != nil {
            Divider()
            Text("Analyze the swing too").font(.headline)
            Text("The main faults and what to work on, from this same clip. It needs your whole body in the picture.")
                .font(.footnote)
                .foregroundStyle(.secondary)
            Toggle("I swing left-handed", isOn: $shot.leftHanded)
            Button("Analyze this swing") { shot.readSwing() }
                .buttonStyle(.borderedProminent)
                .disabled(shot.working != nil || shot.playing)
            if let message = shot.swingFailure { Text(message).foregroundStyle(.red) }
            if let report = shot.swing { swingReport(report) }
        }
    }

    @ViewBuilder private func results(_ launch: Launch) -> some View {
        let flight = estimate(shot.club, launch)
        let plausible = launch.mph >= 15 && launch.mph <= 215 && launch.deg > -5
        Grid(alignment: .leading, horizontalSpacing: 24, verticalSpacing: 8) {
            GridRow {
                stat("Ball speed", "\(Int(launch.mph.rounded())) mph")
                stat("Launch", String(format: "%.1f°", launch.deg))
            }
            GridRow {
                stat("Carry, estimated", "\(Int(flight.carry.rounded())) yd")
                stat("Peak height", "\(Int(flight.apex.rounded())) ft")
            }
        }
        if plausible {
            Text("What this shot says").font(.headline)
            ForEach(reading(shot.club, launch), id: \.self) { line in Text("• " + line) }
        } else {
            Text("That doesn't look like a golf shot. Check that the circle fits the ball.").foregroundStyle(.red)
        }
        Text("Measured from \(shot.followed?.track.points.count ?? 0) frames of ball flight. Carry is worked out for still air and level ground, assuming \(Int(flight.spin)) rpm of backspin; a camera can't see spin or curve.")
            .font(.footnote)
            .foregroundStyle(.secondary)
        Button("Mark it again") {
            shot.followed = nil
            shot.swing = nil
        }
        .buttonStyle(.bordered)

        Divider()
        Text("Analyze the swing too").font(.headline)
        Text("The main faults and what to work on, from this same clip. It needs your whole body in the picture, filmed from the side you face.")
            .font(.footnote)
            .foregroundStyle(.secondary)
        Toggle("I swing left-handed", isOn: $shot.leftHanded)
        Button("Analyze this swing") { shot.readSwing() }
            .buttonStyle(.borderedProminent)
            .disabled(shot.working != nil)
        if let message = shot.swingFailure { Text(message).foregroundStyle(.red) }
        if let report = shot.swing { swingReport(report) }
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading) {
            Text(label.uppercased()).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.title2.bold())
        }
    }

    @ViewBuilder private func swingReport(_ report: SwingReport) -> some View {
        ScrollView(.horizontal) {
            HStack {
                ForEach(shot.swingShots, id: \.0) { label, picture, pose in
                    VStack {
                        Image(decorative: picture, scale: 1)
                            .resizable()
                            .aspectRatio(contentMode: .fit)
                            .overlay {
                                GeometryReader { geo in
                                    let k = Double(geo.size.width) / Double(picture.width)
                                    Canvas { ctx, _ in
                                        var body = Path()
                                        for (a, b) in pose.bones where a.v > 0.1 && b.v > 0.1 {
                                            body.move(to: CGPoint(x: a.x * k, y: a.y * k))
                                            body.addLine(to: CGPoint(x: b.x * k, y: b.y * k))
                                        }
                                        ctx.stroke(body, with: .color(.black.opacity(0.6)), lineWidth: 4)
                                        ctx.stroke(body, with: .color(.yellow), lineWidth: 2)
                                    }
                                }
                            }
                            .frame(height: 220)
                        Text(label).font(.caption)
                    }
                }
            }
        }
        Text("What to work on").font(.headline)
        if report.findings.isEmpty {
            Text("Nothing stood out in what this camera angle can show.")
        }
        ForEach(report.findings) { finding in
            VStack(alignment: .leading, spacing: 2) {
                Text(finding.title).bold()
                Text(finding.detail)
                Text("Try: " + finding.tip).foregroundStyle(.secondary)
            }
        }
        if !report.good.isEmpty {
            Text("What's working").font(.headline)
            ForEach(report.good, id: \.self) { line in Text("• " + line) }
        }
        Text("Measurements").font(.headline)
        ForEach(report.facts, id: \.0) { name, value in
            HStack {
                Text(name).foregroundStyle(.secondary)
                Spacer()
                Text(value).bold()
            }
        }
        Text("Worked out on this phone from the positions of your joints. One camera gives a flat picture, so anything towards or away from the camera can't be seen.")
            .font(.footnote)
            .foregroundStyle(.secondary)
    }
}

/// The clip playing, for the tracer to draw over.
struct PlayerView: UIViewRepresentable {
    let player: AVPlayer

    final class Layered: UIView {
        override class var layerClass: AnyClass { AVPlayerLayer.self }
    }

    func makeUIView(context: Context) -> Layered {
        let view = Layered()
        if let layer = view.layer as? AVPlayerLayer {
            layer.player = player
            layer.videoGravity = .resizeAspect
        }
        return view
    }

    func updateUIView(_ view: Layered, context: Context) {}
}
