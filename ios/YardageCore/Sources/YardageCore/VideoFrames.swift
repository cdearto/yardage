// Reading a video file frame by frame, in order, with each frame's exact time.

import AVFoundation
import CoreGraphics
import ImageIO

public struct VideoInfo {
    public var width: Int  // as displayed, after the file's rotation
    public var height: Int
    public var duration: Double
    public var fps: Double
    public var quarterTurns: Int  // clockwise quarter turns from stored pixels to upright

    /// The orientation to give Vision so it sees stored pixels upright.
    public var orientation: CGImagePropertyOrientation {
        switch quarterTurns {
        case 1: return .right
        case 2: return .down
        case 3: return .left
        default: return .up
        }
    }
}

public enum VideoError: Error {
    case noVideo
    case unreadable
}

public final class FrameReader {
    public let info: VideoInfo
    private let reader: AVAssetReader
    private let output: AVAssetReaderTrackOutput

    /// Opens `url` for reading from `from` seconds onwards.
    public init(url: URL, from: Double = 0) async throws {
        let asset = AVURLAsset(url: url)
        guard let track = try await asset.loadTracks(withMediaType: .video).first else { throw VideoError.noVideo }
        let (size, transform, rate) = try await track.load(.naturalSize, .preferredTransform, .nominalFrameRate)
        let duration = try await asset.load(.duration).seconds
        // A quarter turn clockwise shows as (a, b) = (0, 1) in the track's transform.
        let turns = ((Int((atan2(transform.b, transform.a) / (Double.pi / 2)).rounded()) % 4) + 4) % 4
        let w = Int(size.width.rounded()), h = Int(size.height.rounded())
        info = VideoInfo(
            width: turns % 2 == 0 ? w : h, height: turns % 2 == 0 ? h : w,
            duration: duration, fps: Double(rate), quarterTurns: turns)

        reader = try AVAssetReader(asset: asset)
        output = AVAssetReaderTrackOutput(
            track: track,
            outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange])
        output.alwaysCopiesSampleData = false
        reader.add(output)
        reader.timeRange = CMTimeRange(start: CMTime(seconds: max(0, from), preferredTimescale: 600), duration: .positiveInfinity)
        guard reader.startReading() else { throw VideoError.unreadable }
    }

    /// The next frame's time and pixels as stored, or nil at the end.
    public func nextBuffer() -> (t: Double, buffer: CVPixelBuffer)? {
        while let sample = output.copyNextSampleBuffer() {
            if let buffer = CMSampleBufferGetImageBuffer(sample) {
                return (CMSampleBufferGetPresentationTimeStamp(sample).seconds, buffer)
            }
        }
        return nil
    }

    /// The next frame's time and brightness, upright, or nil at the end.
    public func next() -> (t: Double, gray: Gray)? {
        guard let (t, buffer) = nextBuffer() else { return nil }
        return (t, upright(buffer, quarterTurns: info.quarterTurns))
    }

    public func cancel() {
        reader.cancelReading()
    }
}

/// The brightness plane of a frame, turned the way the video is meant to be seen.
func upright(_ buffer: CVPixelBuffer, quarterTurns: Int) -> Gray {
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    let w = CVPixelBufferGetWidthOfPlane(buffer, 0), h = CVPixelBufferGetHeightOfPlane(buffer, 0)
    let stride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
    guard let base = CVPixelBufferGetBaseAddressOfPlane(buffer, 0) else { return Gray(w: 1, h: 1, d: [0]) }
    let src = base.assumingMemoryBound(to: UInt8.self)
    let ow = quarterTurns % 2 == 0 ? w : h, oh = quarterTurns % 2 == 0 ? h : w
    var out = [UInt8](repeating: 0, count: ow * oh)
    out.withUnsafeMutableBufferPointer { dst in
        switch quarterTurns {
        case 1:  // stored (sx, sy) shows at (h - 1 - sy, sx)
            for sy in 0..<h { for sx in 0..<w { dst[sx * ow + (h - 1 - sy)] = src[sy * stride + sx] } }
        case 2:
            for sy in 0..<h { for sx in 0..<w { dst[(h - 1 - sy) * ow + (w - 1 - sx)] = src[sy * stride + sx] } }
        case 3:  // stored (sx, sy) shows at (sy, w - 1 - sx)
            for sy in 0..<h { for sx in 0..<w { dst[(w - 1 - sx) * ow + sy] = src[sy * stride + sx] } }
        default:
            for sy in 0..<h { for sx in 0..<w { dst[sy * ow + sx] = src[sy * stride + sx] } }
        }
    }
    return Gray(w: ow, h: oh, d: out)
}
