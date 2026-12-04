import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

struct EncodeSummary: Encodable {
  let frameCount: Int
  let mp4Bytes: Int64
  let gifBytes: Int64
  let gifFrames: Int
}

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

func loadCGImage(at url: URL) -> CGImage? {
  guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else {
    return nil
  }
  return CGImageSourceCreateImageAtIndex(source, 0, nil)
}

func scaleCGImage(_ image: CGImage, width: Int, height: Int) -> CGImage? {
  if image.width == width && image.height == height {
    return image
  }
  let colorSpace = CGColorSpaceCreateDeviceRGB()
  let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
  guard
    let ctx = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    )
  else {
    return nil
  }
  ctx.interpolationQuality = .high
  ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  return ctx.makeImage()
}

func createPixelBuffer(from image: CGImage, pool: CVPixelBufferPool?, width: Int, height: Int) -> CVPixelBuffer? {
  var pixelBuffer: CVPixelBuffer?
  let status: CVReturn
  if let pool {
    status = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pixelBuffer)
  } else {
    let attrs: [String: Any] = [
      kCVPixelBufferCGImageCompatibilityKey as String: true,
      kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
    ]
    status = CVPixelBufferCreate(
      kCFAllocatorDefault,
      width,
      height,
      kCVPixelFormatType_32BGRA,
      attrs as CFDictionary,
      &pixelBuffer
    )
  }
  guard status == kCVReturnSuccess, let buffer = pixelBuffer else {
    return nil
  }

  CVPixelBufferLockBaseAddress(buffer, [])
  defer { CVPixelBufferUnlockBaseAddress(buffer, []) }

  guard let baseAddress = CVPixelBufferGetBaseAddress(buffer) else {
    return nil
  }
  let bytesPerRow = CVPixelBufferGetBytesPerRow(buffer)
  let colorSpace = CGColorSpaceCreateDeviceRGB()
  let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
  guard
    let ctx = CGContext(
      data: baseAddress,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: bytesPerRow,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    )
  else {
    return nil
  }
  ctx.interpolationQuality = .high
  ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  return buffer
}

let args = CommandLine.arguments
guard args.count >= 7 else {
  fail("Usage: swift scripts/encode-demo-media.swift <framesDir> <mp4OutPath> <gifOutPath> <mp4Fps> <gifStep> <gifDelaySec> [gifWidth] [gifHeight]")
}

let framesDir = URL(fileURLWithPath: args[1], isDirectory: true)
let mp4OutUrl = URL(fileURLWithPath: args[2])
let gifOutUrl = URL(fileURLWithPath: args[3])
let mp4Fps = max(1, Int(args[4]) ?? 12)
let gifStep = max(1, Int(args[5]) ?? 3)
let gifDelaySec = max(0.04, Double(args[6]) ?? 0.25)
let gifWidth = args.count >= 8 ? max(160, Int(args[7]) ?? 768) : 768
let gifHeight = args.count >= 9 ? max(90, Int(args[8]) ?? 432) : 432

let fm = FileManager.default
try fm.createDirectory(at: mp4OutUrl.deletingLastPathComponent(), withIntermediateDirectories: true)
try fm.createDirectory(at: gifOutUrl.deletingLastPathComponent(), withIntermediateDirectories: true)
if fm.fileExists(atPath: mp4OutUrl.path) { try fm.removeItem(at: mp4OutUrl) }
if fm.fileExists(atPath: gifOutUrl.path) { try fm.removeItem(at: gifOutUrl) }

let allFiles = try fm.contentsOfDirectory(at: framesDir, includingPropertiesForKeys: nil)
let frameUrls = allFiles
  .filter { $0.pathExtension.lowercased() == "png" }
  .sorted { $0.lastPathComponent < $1.lastPathComponent }

guard let firstUrl = frameUrls.first, let firstImage = loadCGImage(at: firstUrl) else {
  fail("No PNG frames found in \(framesDir.path)")
}

let videoWidth = firstImage.width
let videoHeight = firstImage.height

let writer = try AVAssetWriter(outputURL: mp4OutUrl, fileType: .mp4)
let videoSettings: [String: Any] = [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: videoWidth,
  AVVideoHeightKey: videoHeight,
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: 1_800_000,
    AVVideoMaxKeyFrameIntervalKey: mp4Fps * 2,
    AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
  ],
]
let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
videoInput.expectsMediaDataInRealTime = false

let pixelBufferAttrs: [String: Any] = [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
  kCVPixelBufferWidthKey as String: videoWidth,
  kCVPixelBufferHeightKey as String: videoHeight,
  kCVPixelBufferCGImageCompatibilityKey as String: true,
  kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
]
let adaptor = AVAssetWriterInputPixelBufferAdaptor(
  assetWriterInput: videoInput,
  sourcePixelBufferAttributes: pixelBufferAttrs
)

guard writer.canAdd(videoInput) else {
  fail("AVAssetWriter cannot add H.264 video input")
}
writer.add(videoInput)
guard writer.startWriting() else {
  fail("AVAssetWriter startWriting failed: \(writer.error?.localizedDescription ?? "unknown")")
}
writer.startSession(atSourceTime: .zero)

let selectedGifCount = (0..<frameUrls.count).filter { $0 % gifStep == 0 }.count
guard
  let gifDestination = CGImageDestinationCreateWithURL(
    gifOutUrl as CFURL,
    UTType.gif.identifier as CFString,
    selectedGifCount,
    nil
  )
else {
  fail("Failed to create CGImageDestination for GIF at \(gifOutUrl.path)")
}

let gifFileProps: [String: Any] = [
  kCGImagePropertyGIFDictionary as String: [
    kCGImagePropertyGIFLoopCount as String: 0,
  ]
]
CGImageDestinationSetProperties(gifDestination, gifFileProps as CFDictionary)

let gifFrameProps: [String: Any] = [
  kCGImagePropertyGIFDictionary as String: [
    kCGImagePropertyGIFDelayTime as String: gifDelaySec,
    kCGImagePropertyGIFUnclampedDelayTime as String: gifDelaySec,
  ]
]

var encodedGifFrames = 0
for (idx, frameUrl) in frameUrls.enumerated() {
  guard let cgImage = loadCGImage(at: frameUrl) else {
    fail("Failed to decode frame PNG: \(frameUrl.path)")
  }
  while !videoInput.isReadyForMoreMediaData {
    Thread.sleep(forTimeInterval: 0.005)
  }
  guard let buffer = createPixelBuffer(from: cgImage, pool: adaptor.pixelBufferPool, width: videoWidth, height: videoHeight) else {
    fail("Failed to create CVPixelBuffer for frame \(idx)")
  }
  let pts = CMTime(value: Int64(idx), timescale: Int32(mp4Fps))
  if !adaptor.append(buffer, withPresentationTime: pts) {
    fail("Failed to append frame \(idx): \(writer.error?.localizedDescription ?? "unknown")")
  }

  if idx % gifStep == 0, let scaled = scaleCGImage(cgImage, width: gifWidth, height: gifHeight) {
    CGImageDestinationAddImage(gifDestination, scaled, gifFrameProps as CFDictionary)
    encodedGifFrames += 1
  }
}

videoInput.markAsFinished()
let finishSem = DispatchSemaphore(value: 0)
writer.finishWriting {
  finishSem.signal()
}
finishSem.wait()

if writer.status != .completed {
  fail("AVAssetWriter failed: \(writer.error?.localizedDescription ?? "unknown")")
}
if !CGImageDestinationFinalize(gifDestination) {
  fail("CGImageDestinationFinalize failed for GIF at \(gifOutUrl.path)")
}

let mp4Attrs = try fm.attributesOfItem(atPath: mp4OutUrl.path)
let gifAttrs = try fm.attributesOfItem(atPath: gifOutUrl.path)
let summary = EncodeSummary(
  frameCount: frameUrls.count,
  mp4Bytes: (mp4Attrs[.size] as? NSNumber)?.int64Value ?? 0,
  gifBytes: (gifAttrs[.size] as? NSNumber)?.int64Value ?? 0,
  gifFrames: encodedGifFrames
)
let jsonData = try JSONEncoder().encode(summary)
print(String(data: jsonData, encoding: .utf8) ?? "{}")
