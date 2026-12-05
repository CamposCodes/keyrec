import { snapToEvenPixels } from '../../shared/capture/region'
import type { CaptureRequest } from '../../shared/ipc/recorder'

type Region = NonNullable<NonNullable<CaptureRequest['video']>['region']>

export function frameCrop(region: Region, width: number, height: number) {
  const horizontal = width / region.displayWidth
  const vertical = height / region.displayHeight
  return snapToEvenPixels(
    {
      x: region.x * horizontal,
      y: region.y * vertical,
      width: region.width * horizontal,
      height: region.height * vertical,
    },
    { width, height },
  )
}

function canvasCrop(source: MediaStreamTrack, region: Region, frameRate: number) {
  const video = document.createElement('video')
  video.muted = true
  const canvas = document.createElement('canvas')
  canvas.width = region.width
  canvas.height = region.height
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('Canvas context unavailable')
  const track = canvas.captureStream(frameRate).getVideoTracks()[0]
  if (!track) throw new Error('Canvas video track unavailable')
  let callback = 0
  let stopped = false
  const draw = () => {
    if (stopped) return
    const rect = frameCrop(region, video.videoWidth, video.videoHeight)
    if (rect.width && rect.height)
      context.drawImage(
        video,
        rect.x,
        rect.y,
        rect.width,
        rect.height,
        0,
        0,
        canvas.width,
        canvas.height,
      )
    callback = video.requestVideoFrameCallback(draw)
  }
  const dispose = () => {
    stopped = true
    video.cancelVideoFrameCallback(callback)
    video.pause()
    video.srcObject = null
    track.stop()
  }
  video.srcObject = new MediaStream([source])
  const ready = video.play().then(draw)
  return { track, ready, dispose }
}

interface FrameStreams {
  MediaStreamTrackProcessor?: new (options: { track: MediaStreamTrack }) => {
    readable: ReadableStream<VideoFrame>
  }
  MediaStreamTrackGenerator?: new (options: {
    kind: 'video'
  }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> }
}

export function cropVideo(
  source: MediaStreamTrack,
  region: Region,
  frameRate: number,
  onFailure: (cause: unknown) => void,
) {
  const { MediaStreamTrackProcessor: Processor, MediaStreamTrackGenerator: Generator } =
    window as Window & FrameStreams
  if (!Processor || !Generator || typeof VideoFrame === 'undefined')
    return canvasCrop(source, region, frameRate)
  // MediaRecorder can encode the entire backing buffer of a generated frame.
  // Materialize only the selected pixels before passing a frame to the generator.
  const surface = new OffscreenCanvas(region.width, region.height)
  const context = surface.getContext('2d', { alpha: false })
  if (!context) return canvasCrop(source, region, frameRate)
  const processor = new Processor({ track: source })
  const track = new Generator({ kind: 'video' })
  const reader = processor.readable.getReader()
  const writer = track.writable.getWriter()
  let stopped = false
  let receivedFrame = false
  const ready = Promise.withResolvers<undefined>()
  const dispose = () => {
    if (stopped) return
    stopped = true
    void reader.cancel().catch(() => undefined)
    void writer.abort().catch(() => undefined)
    track.stop()
  }
  const pump = async () => {
    try {
      while (!stopped) {
        const { done, value: frame } = await reader.read()
        if (done) break
        try {
          const rect = frameCrop(region, frame.displayWidth, frame.displayHeight)
          if (!rect.width || !rect.height) throw new Error('Empty source region')
          context.drawImage(
            frame,
            rect.x,
            rect.y,
            rect.width,
            rect.height,
            0,
            0,
            region.width,
            region.height,
          )
          const output = new VideoFrame(surface, { timestamp: frame.timestamp })
          try {
            await writer.write(output)
          } finally {
            output.close()
          }
          receivedFrame = true
          ready.resolve(undefined)
        } finally {
          frame.close()
        }
      }
      if (!receivedFrame) throw new Error('Source ended before the first cropped frame')
      if (!stopped) await writer.close()
    } catch (cause) {
      if (!receivedFrame) ready.reject(cause)
      else if (!stopped) onFailure(cause)
    } finally {
      reader.releaseLock()
      writer.releaseLock()
    }
  }
  void pump()
  return { track, ready: ready.promise, dispose }
}
