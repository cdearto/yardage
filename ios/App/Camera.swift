import AVFoundation
import SwiftUI

/// The back camera at its fastest frame rate, recording to a file.
final class Camera: NSObject, ObservableObject, AVCaptureFileOutputRecordingDelegate {
    let session = AVCaptureSession()
    @Published var fps = 0.0
    @Published var recording = false
    @Published var problem: String?
    var onClip: ((URL) -> Void)?

    private let output = AVCaptureMovieFileOutput()
    private let queue = DispatchQueue(label: "yardage.camera")
    private var device: AVCaptureDevice?
    private var rotation: AVCaptureDevice.RotationCoordinator?
    private var watching: NSKeyValueObservation?
    private var configured = false

    func start(preview: AVCaptureVideoPreviewLayer) {
        AVCaptureDevice.requestAccess(for: .video) { [weak self] allowed in
            guard let self else { return }
            guard allowed else {
                return self.report("Dead Country Club needs the camera. Allow it in Settings, then come back.")
            }
            self.queue.async {
                self.configure()
                guard let device = self.device else { return }
                DispatchQueue.main.async {
                    // Keeps the picture upright however the phone is propped.
                    let rotation = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: preview)
                    self.rotation = rotation
                    self.watching = rotation.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) { r, _ in
                        DispatchQueue.main.async { preview.connection?.videoRotationAngle = r.videoRotationAngleForHorizonLevelPreview }
                    }
                }
                if !self.session.isRunning { self.session.startRunning() }
            }
        }
    }

    func stop() {
        queue.async {
            if self.output.isRecording { self.output.stopRecording() }
            if self.session.isRunning { self.session.stopRunning() }
        }
    }

    private func report(_ message: String) {
        DispatchQueue.main.async { self.problem = message }
    }

    private func configure() {
        if configured { return }
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
            let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input), session.canAddOutput(output)
        else {
            return report("Couldn't open the back camera.")
        }
        session.beginConfiguration()
        session.addInput(input)
        session.addOutput(output)

        // The fastest format the camera has; among equals, the sharper one, up to 1080p.
        var best: AVCaptureDevice.Format?
        var bestRate = 0.0
        var bestWidth: Int32 = 0
        for format in device.formats {
            let width = CMVideoFormatDescriptionGetDimensions(format.formatDescription).width
            let rate = format.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 0
            if width > 1920 { continue }
            if rate > bestRate || (rate == bestRate && width > bestWidth) {
                best = format
                bestRate = rate
                bestWidth = width
            }
        }
        if let best, (try? device.lockForConfiguration()) != nil {
            device.activeFormat = best
            let frame = CMTime(value: 1, timescale: CMTimeScale(bestRate))
            device.activeVideoMinFrameDuration = frame
            device.activeVideoMaxFrameDuration = frame
            // A short shutter keeps the ball from smearing; the camera still sets the rest.
            let shutter = CMTime(value: 1, timescale: 1000)
            if shutter >= best.minExposureDuration && shutter <= best.maxExposureDuration {
                device.activeMaxExposureDuration = shutter
            }
            device.unlockForConfiguration()
        }
        output.maxRecordedDuration = CMTime(seconds: 60, preferredTimescale: 600)
        session.commitConfiguration()
        self.device = device
        configured = true
        DispatchQueue.main.async { self.fps = bestRate }
    }

    func toggle() {
        let angle = rotation?.videoRotationAngleForHorizonLevelCapture
        queue.async {
            if self.output.isRecording { return self.output.stopRecording() }
            if let angle, let connection = self.output.connection(with: .video), connection.isVideoRotationAngleSupported(angle) {
                connection.videoRotationAngle = angle
            }
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("shot-\(UUID().uuidString).mov")
            self.output.startRecording(to: url, recordingDelegate: self)
            DispatchQueue.main.async { self.recording = true }
        }
    }

    func fileOutput(_ output: AVCaptureFileOutput, didFinishRecordingTo url: URL, from connections: [AVCaptureConnection], error: Error?) {
        // Reaching the time limit arrives as an error with a finished file.
        let finished = error == nil || ((error as NSError?)?.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool) == true
        DispatchQueue.main.async {
            self.recording = false
            if finished { self.onClip?(url) } else { self.problem = "The recording didn't save. Try again." }
        }
    }
}

/// The live camera picture.
struct CameraPreview: UIViewRepresentable {
    let camera: Camera

    final class Preview: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> Preview {
        let view = Preview()
        view.previewLayer.session = camera.session
        view.previewLayer.videoGravity = .resizeAspect
        camera.start(preview: view.previewLayer)
        return view
    }

    func updateUIView(_ view: Preview, context: Context) {}
}

struct CameraScreen: View {
    @StateObject private var camera = Camera()
    let onClip: (URL) -> Void

    var body: some View {
        VStack(spacing: 12) {
            CameraPreview(camera: camera)
                .background(Color.black)
                .clipShape(RoundedRectangle(cornerRadius: 10))
            if let problem = camera.problem {
                Text(problem).foregroundStyle(.red)
            } else if camera.recording {
                Text("Filming. Hit your shot, then come back and stop. It stops by itself after a minute.")
            } else {
                Text(camera.fps > 0 ? "Filming at \(Int(camera.fps)) frames a second." : "Opening the camera…")
                Text("For ball speed: side on, 3 to 5 big steps away, the ball near the edge you're hitting away from. For a shot tracer: a few steps behind the ball, with the ball and the sky above your target in the picture. Either way, phone propped still.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Button(camera.recording ? "Stop filming" : "Start filming") { camera.toggle() }
                .buttonStyle(.borderedProminent)
                .tint(camera.recording ? .red : .green)
                .disabled(camera.fps == 0)
        }
        .padding()
        .onAppear { camera.onClip = onClip }
        .onDisappear { camera.stop() }
    }
}
