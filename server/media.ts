import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { FFMPEG, FFPROBE } from './config.ts'

export interface ProbeInfo {
  container: string | null
  durationSec: number | null
  sizeBytes: number | null
  bitrateKbps: number | null
  hasVideo: boolean
  hasAudio: boolean
  width: number | null
  height: number | null
  rotation: number
  videoCodec: string | null
  audioCodec: string | null
  audioBitrateKbps: number | null
  sampleRate: number | null
  channels: number | null
  sampleFmt: string | null
  tags: Record<string, string>
  isStillImageVideo: boolean
}

export class MediaError extends Error {
  constructor(public code: string, message: string, public recover?: string) { super(message) }
}

function run(bin: string, args: string[], opts: { timeoutMs?: number; signal?: AbortSignal } = {}) {
  return new Promise<{ stdout: string; stderr: string; code: number }>((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true })
    let stdout = '', stderr = ''
    p.stdout.on('data', d => { stdout += d })
    p.stderr.on('data', d => { stderr += d; if (stderr.length > 200_000) stderr = stderr.slice(-100_000) })
    const t = opts.timeoutMs ? setTimeout(() => p.kill('SIGKILL'), opts.timeoutMs) : null
    const onAbort = () => p.kill('SIGKILL')
    opts.signal?.addEventListener('abort', onAbort)
    p.on('error', reject)
    p.on('close', code => {
      if (t) clearTimeout(t)
      opts.signal?.removeEventListener('abort', onAbort)
      resolve({ stdout, stderr, code: code ?? -1 })
    })
  })
}

/** 用 ffprobe 读取真实媒体信息（本地文件或远程地址） */
export async function probe(input: string, timeoutMs = 30_000): Promise<ProbeInfo> {
  if (!FFPROBE) throw new MediaError('FFPROBE_MISSING', '服务器缺少 ffprobe')
  const { stdout, code, stderr } = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', input], { timeoutMs })
  if (code !== 0) {
    // 不向用户暴露服务器上的文件路径
    const last = (stderr.trim().split('\n').pop() || '').split(input).join('').replace(/^[:\s]+/, '').trim()
    throw new MediaError('NOT_DECODABLE', '无法解析该媒体文件' + (last ? '：' + last : ''), '请确认文件未损坏，或换一个文件')
  }
  const j = JSON.parse(stdout || '{}')
  const streams: any[] = j.streams || []
  const v = streams.find(s => s.codec_type === 'video' && !(s.disposition?.attached_pic))
  const a = streams.find(s => s.codec_type === 'audio')
  const fmt = j.format || {}
  const num = (x: any) => (x === undefined || x === null || x === 'N/A' || isNaN(Number(x)) ? null : Number(x))
  let rotation = 0
  const sd = v?.side_data_list?.find((s: any) => s.rotation !== undefined)
  if (sd) rotation = Number(sd.rotation) || 0
  else if (v?.tags?.rotate) rotation = Number(v.tags.rotate) || 0
  const tags: Record<string, string> = {}
  for (const [k, val] of Object.entries(fmt.tags || {})) tags[k.toLowerCase()] = String(val)
  const dur = num(fmt.duration) ?? num(v?.duration) ?? num(a?.duration)
  const isStill = !!v && (v.codec_name === 'mjpeg' || v.codec_name === 'png') && (num(v.nb_frames) ?? 2) <= 1
  return {
    container: fmt.format_name || null,
    durationSec: dur,
    sizeBytes: num(fmt.size),
    bitrateKbps: num(fmt.bit_rate) ? Math.round(Number(fmt.bit_rate) / 1000) : null,
    hasVideo: !!v && !isStill,
    hasAudio: !!a,
    width: v ? num(v.width) : null,
    height: v ? num(v.height) : null,
    rotation,
    videoCodec: v?.codec_name || null,
    audioCodec: a?.codec_name || null,
    audioBitrateKbps: num(a?.bit_rate) ? Math.round(Number(a.bit_rate) / 1000) : null,
    sampleRate: num(a?.sample_rate),
    channels: num(a?.channels),
    sampleFmt: a?.sample_fmt || null,
    tags,
    isStillImageVideo: isStill,
  }
}

/** 运行 ffmpeg，进度来自 -progress 输出的 out_time（真实数据），无时长时为 null */
export function ffmpeg(args: string[], opts: { durationSec?: number | null; onProgress?: (p: number | null) => void; signal?: AbortSignal } = {}) {
  return new Promise<void>((resolve, reject) => {
    if (!FFMPEG) return reject(new MediaError('FFMPEG_MISSING', '服务器缺少 ffmpeg'))
    const p = spawn(FFMPEG, ['-hide_banner', '-y', '-nostats', '-progress', 'pipe:1', ...args], { windowsHide: true })
    let stderr = ''
    let buf = ''
    p.stdout.on('data', d => {
      buf += d
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() || ''
      for (const line of lines) {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line)
        if (m && opts.durationSec) opts.onProgress?.(Math.min(0.999, Number(m[1]) / 1e6 / opts.durationSec))
      }
    })
    p.stderr.on('data', d => { stderr += d; if (stderr.length > 100_000) stderr = stderr.slice(-50_000) })
    const onAbort = () => p.kill('SIGKILL')
    opts.signal?.addEventListener('abort', onAbort)
    p.on('error', reject)
    p.on('close', code => {
      opts.signal?.removeEventListener('abort', onAbort)
      if (opts.signal?.aborted) return reject(new MediaError('CANCELED', '已取消'))
      if (code === 0) return resolve()
      const tail = stderr.trim().split(/\r?\n/).slice(-3).join(' | ')
      reject(new MediaError('FFMPEG_FAILED', '转换失败：' + tail.slice(0, 400), '可重试，或换一个源文件'))
    })
  })
}

/** 截取一帧为 JPEG，可附加滤镜（用于水印选区预览） */
export async function grabFrame(input: string, atSec: number, out: string, vf?: string) {
  const args = ['-ss', String(Math.max(0, atSec)), '-i', input, '-frames:v', '1', '-q:v', '3']
  if (vf) args.push('-vf', vf)
  args.push(out)
  await ffmpeg(args)
  if (!fs.existsSync(out)) throw new MediaError('FRAME_FAILED', '无法截取画面')
}

export const VIDEO_IN = ['mp4', 'mov', 'webm', 'm4v', 'mkv']
export const AUDIO_IN = ['mp3', 'wav', 'm4a', 'flac', 'aac', 'ogg', 'opus']
export const VIDEO_OUT = ['mp4', 'webm'] as const
export const AUDIO_OUT = ['mp3', 'wav', 'm4a', 'flac'] as const
export const EXTRACT_OUT = ['mp3', 'm4a', 'wav'] as const
export const MP3_PRESETS = [128, 192, 256, 320]
export const M4A_PRESETS = [96, 128, 192, 256]

export const MIME: Record<string, string> = {
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/opus',
  vtt: 'text/vtt', srt: 'application/x-subrip', jpg: 'image/jpeg',
}

export interface ConvertPlan { args: string[]; mode: 'remux' | 'transcode'; summary: string; estBytes: number | null }

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** 根据真实容器与编码生成 ffmpeg 参数：兼容则换封装，否则转码（FR-19） */
export function planConvert(src: string, info: ProbeInfo, target: string, opt: { height?: number | null; bitrateKbps?: number | null }, out: string): ConvertPlan {
  const isVideoTarget = (VIDEO_OUT as readonly string[]).includes(target)
  const dur = info.durationSec || 0
  if (isVideoTarget) {
    if (!info.hasVideo) throw new MediaError('NO_VIDEO', '该素材没有视频画面，只能输出音频格式')
    const srcH = info.height || 0
    const portrait = Math.abs(info.rotation) % 180 === 90
    const displayShort = Math.min(info.width || 0, srcH) // 以短边作为「p」分辨率
    const scaleWanted = opt.height && displayShort && opt.height < displayShort ? opt.height : null
    const vc = info.videoCodec || ''
    const ac = info.audioCodec || ''
    const canCopy = !scaleWanted && (target === 'mp4'
      ? ['h264', 'hevc', 'mpeg4', 'av1'].includes(vc) && (!info.hasAudio || ['aac', 'mp3', 'alac', 'ac3', 'opus'].includes(ac))
      : ['vp8', 'vp9', 'av1'].includes(vc) && (!info.hasAudio || ['opus', 'vorbis'].includes(ac)))
    const args = ['-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '0']
    if (canCopy) {
      args.push('-c', 'copy')
      if (target === 'mp4') args.push('-movflags', '+faststart')
      args.push(out)
      return { args, mode: 'remux', summary: '容器兼容：直接换封装，画质与音质不变', estBytes: info.sizeBytes }
    }
    // 缩放：按短边缩到目标，保持比例（考虑竖屏）
    // ffmpeg 会先自动旋转，再执行滤镜，所以按显示方向计算
    const w = portrait ? srcH : (info.width || 0)
    const h = portrait ? (info.width || 0) : srcH
    let vf: string | null = null
    let outW = w, outH = h
    if (scaleWanted) {
      if (w >= h) { outH = scaleWanted; outW = even(w * scaleWanted / h); vf = `scale=-2:${scaleWanted}` }
      else { outW = scaleWanted; outH = even(h * scaleWanted / w); vf = `scale=${scaleWanted}:-2` }
    }
    if (target === 'mp4') {
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p')
      if (vf) args.push('-vf', vf)
      if (info.hasAudio) { if (ac === 'aac' ) args.push('-c:a', 'copy'); else args.push('-c:a', 'aac', '-b:a', '192k') }
      args.push('-movflags', '+faststart', out)
    } else {
      args.push('-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0', '-row-mt', '1', '-deadline', 'realtime', '-cpu-used', '8')
      if (vf) args.push('-vf', vf)
      if (info.hasAudio) args.push('-c:a', 'libopus', '-b:a', '160k')
      args.push(out)
    }
    const pixels = (outW || 1280) * (outH || 720)
    const estVideoKbps = target === 'mp4' ? pixels / (1280 * 720) * 2500 : pixels / (1280 * 720) * 1800
    const est = dur ? Math.round((estVideoKbps + (info.hasAudio ? 192 : 0)) * 1000 / 8 * dur) : null
    return { args, mode: 'transcode', summary: `重新编码为 ${target.toUpperCase()}${scaleWanted ? `，${scaleWanted}p` : '，原分辨率'}`, estBytes: est }
  }
  // 音频目标
  if (!info.hasAudio) throw new MediaError('NO_AUDIO', '该素材没有音轨，无法输出音频', '请选择带声音的素材')
  const ac = info.audioCodec || ''
  const args = ['-i', src, '-map', '0:a:0', '-vn', '-map_metadata', '0']
  const br = opt.bitrateKbps || null
  let mode: 'remux' | 'transcode' = 'transcode'
  let estKbps: number | null = null
  let summary = ''
  if (target === 'mp3') {
    if (ac === 'mp3' && !br) { args.push('-c:a', 'copy'); mode = 'remux'; estKbps = info.audioBitrateKbps; summary = '源为 MP3：直接复制音频流' }
    else { const b = br || 320; args.push('-c:a', 'libmp3lame', '-b:a', `${b}k`, '-id3v2_version', '3'); estKbps = b; summary = `编码为 MP3 ${b} kbps` }
  } else if (target === 'm4a') {
    if (ac === 'aac' && !br) { args.push('-c:a', 'copy'); mode = 'remux'; estKbps = info.audioBitrateKbps; summary = '源为 AAC：直接换封装，音质不变' }
    else if (ac === 'alac' && !br) { args.push('-c:a', 'copy'); mode = 'remux'; summary = '源为 ALAC：直接换封装' }
    else { const b = br || 256; args.push('-c:a', 'aac', '-b:a', `${b}k`); estKbps = b; summary = `编码为 AAC ${b} kbps` }
    args.push('-movflags', '+faststart')
  } else if (target === 'wav') {
    const deep = /s32|flt|dbl|s24/.test(info.sampleFmt || '')
    args.push('-c:a', deep ? 'pcm_s24le' : 'pcm_s16le')
    estKbps = info.sampleRate && info.channels ? Math.round(info.sampleRate * info.channels * (deep ? 24 : 16) / 1000) : 1411
    summary = `无损 PCM（${deep ? 24 : 16} bit），保留声道与采样率`
  } else if (target === 'flac') {
    if (ac === 'flac') { args.push('-c:a', 'copy'); mode = 'remux'; summary = '源为 FLAC：直接复制' }
    else { args.push('-c:a', 'flac', '-compression_level', '5'); summary = '无损 FLAC 编码，保留声道与采样率' }
    estKbps = info.audioBitrateKbps ? Math.max(info.audioBitrateKbps, 600) : 800
  } else throw new MediaError('BAD_TARGET', '不支持的目标格式')
  args.push(out)
  const lossyToLossless = ['wav', 'flac'].includes(target) && ['mp3', 'aac', 'opus', 'vorbis'].includes(ac)
  if (lossyToLossless) summary += '（源为有损格式，输出保留源音质，不会提升音质）'
  return { args, mode, summary, estBytes: dur && estKbps ? Math.round(estKbps * 1000 / 8 * dur) : null }
}
