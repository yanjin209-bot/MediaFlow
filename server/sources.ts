// 来源适配器：解析链接 → 素材信息；下载 → 本地文件（需求文档第 4、5、8 节）
import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { DOUYIN_PARSER_URL, FFMPEG, TMP_DIR, ytdlp } from './config.ts'
import { MediaError, ffmpeg, probe, AUDIO_IN, VIDEO_IN } from './media.ts'
import type { Capability, FormatOption, Platform, Segment, SubtitleTrack, ActionKey, MediaKind } from '../shared/types.ts'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'

export function extractUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s<>"'，。！？、；）)\]】]+/i)
  return m ? m[0].replace(/[.,;!?]+$/, '') : null
}

export function detectPlatform(url: string): Platform {
  let host = ''
  try { host = new URL(url).hostname.toLowerCase() } catch { return 'unknown' }
  if (/(^|\.)douyin\.com$|(^|\.)iesdouyin\.com$/.test(host)) return 'douyin'
  if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(host)) return 'youtube'
  if (/(^|\.)bilibili\.com$|(^|\.)b23\.tv$/.test(host)) return 'bilibili'
  if (/(^|\.)music\.163\.com$|(^|\.)163cn\.tv$/.test(host)) return 'netease'
  if (/(^|\.)y\.qq\.com$|(^|\.)c6\.y\.qq\.com$/.test(host)) return 'qqmusic'
  if (/(^|\.)kugou\.com$/.test(host)) return 'kugou'
  return 'direct'
}

export const PLATFORM_LABEL: Record<Platform, string> = {
  douyin: '抖音', youtube: 'YouTube', bilibili: 'Bilibili', netease: '网易云音乐', qqmusic: 'QQ 音乐', kugou: '酷狗音乐',
  direct: '直链', upload: '本地上传', unknown: '未知来源',
}

/** 规范化链接，用于同一素材去重 */
export function normalizeUrl(url: string, platform: Platform, sourceId?: string) {
  if (sourceId) return `${platform}:${sourceId}`
  try { const u = new URL(url); u.hash = ''; return u.toString() } catch { return url }
}

export interface Resolved {
  platform: Platform
  url: string
  sourceId?: string
  title: string
  artist?: string
  thumbnail?: string
  durationSec: number | null
  mediaKind: MediaKind
  hasVideo: boolean
  hasAudio: boolean
  width?: number | null
  height?: number | null
  container?: string | null
  videoCodec?: string | null
  audioCodec?: string | null
  bitrateKbps?: number | null
  sizeBytes?: number | null
  formats: FormatOption[]
  capabilities: Record<ActionKey, Capability>
  subtitles: SubtitleTrack[]
  musicAvailability?: 'full' | 'preview' | 'unavailable'
  platformMeta?: any
}

const no = (reason: string): Capability => ({ ok: false, reason })
const yes: Capability = { ok: true }

export function capsFor(kind: MediaKind, hasAudio: boolean, hasVideo: boolean, downloadable: Capability, extra: Partial<Record<ActionKey, Capability>> = {}): Record<ActionKey, Capability> {
  const ffOk = !!FFMPEG
  return {
    download: downloadable,
    convert: !downloadable.ok && !extra.convert ? no('需先能获取源文件') : ffOk ? yes : no('服务器缺少 ffmpeg'),
    extract: kind === 'audio' ? no('素材本身就是音频，可直接转格式')
      : !hasAudio ? no('视频没有音轨，无法提取') : !downloadable.ok ? no('需先能获取源文件') : ffOk ? yes : no('服务器缺少 ffmpeg'),
    watermark: !hasVideo ? no('仅视频素材可处理水印') : ffOk ? yes : no('服务器缺少 ffmpeg'),
    summarize: !hasAudio ? no('无音轨也无字幕，无法生成文字结果') : yes,
    ...extra,
  }
}

// ---------- 统一入口 ----------
export async function resolveLink(input: string): Promise<Resolved> {
  const url = extractUrl(input)
  if (!url) throw new MediaError('NO_URL', '没有在输入中识别到链接', '请粘贴视频/音乐链接或整段分享文案，也可以直接上传文件')
  const platform = detectPlatform(url)
  switch (platform) {
    case 'douyin': return resolveDouyin(url)
    case 'youtube': return resolveYtDlp(url, platform)
    case 'bilibili': return resolveBilibili(url)
    case 'netease': case 'qqmusic': case 'kugou':
      throw new MediaError('SOURCE_UNVERIFIED', `${PLATFORM_LABEL[platform]}单曲来源尚未通过验收，暂不可用`,
        '首版先支持可直接下载的音频直链；也可以上传本地音频文件')
    default: return resolveDirect(url)
  }
}

// ---------- 直链 ----------
async function headInfo(url: string) {
  let res = await fetch(url, { method: 'HEAD', redirect: 'follow', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) }).catch(() => null)
  if (!res || !res.ok || !res.headers.get('content-type')) {
    res = await fetch(url, { headers: { 'user-agent': UA, range: 'bytes=0-0' }, redirect: 'follow', signal: AbortSignal.timeout(15000) }).catch(() => null)
    try { await res?.body?.cancel() } catch { /* ignore */ }
  }
  if (!res) throw new MediaError('UNREACHABLE', '链接无法访问', '请检查链接是否有效，或改为上传文件')
  if (res.status === 404 || res.status === 410) throw new MediaError('LINK_GONE', `链接已失效（HTTP ${res.status}）`, '请更换链接或上传文件')
  if (res.status >= 400) throw new MediaError('UNREACHABLE', `链接无法访问（HTTP ${res.status}）`, '请更换链接或上传文件')
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  const range = res.headers.get('content-range')
  const len = range ? Number(range.split('/')[1]) : Number(res.headers.get('content-length'))
  return { type, size: Number.isFinite(len) && len > 1 ? len : null, finalUrl: res.url || url }
}

function nameFromUrl(u: string) {
  try { return decodeURIComponent(path.basename(new URL(u).pathname)) || '未命名素材' } catch { return '未命名素材' }
}

async function resolveDirect(url: string): Promise<Resolved> {
  const h = await headInfo(url)
  const ext = path.extname(new URL(h.finalUrl).pathname).slice(1).toLowerCase()
  const isMedia = h.type.startsWith('video/') || h.type.startsWith('audio/') || VIDEO_IN.includes(ext) || AUDIO_IN.includes(ext) || h.type === 'application/octet-stream'
  if (!isMedia || h.type.startsWith('text/')) {
    throw new MediaError('NOT_MEDIA', '这不是可直接下载的媒体链接（返回的是网页）', '请粘贴 抖音 / YouTube / Bilibili 链接，或音视频文件直链，也可以上传文件')
  }
  const info = await probe(h.finalUrl, 25000)
  const kind: MediaKind = info.hasVideo ? 'video' : info.hasAudio ? 'audio' : 'unknown'
  if (kind === 'unknown') throw new MediaError('NO_STREAMS', '链接内容中没有可用的音视频流', '请更换链接')
  const title = info.tags.title || nameFromUrl(h.finalUrl).replace(/\.[^.]+$/, '')
  const fileExt = ext || (kind === 'video' ? 'mp4' : 'mp3')
  const formats: FormatOption[] = [{
    id: 'original', label: kind === 'video' ? `原文件 ${info.height ? info.height + 'p' : ''}` : `原音频 ${info.audioBitrateKbps ? info.audioBitrateKbps + ' kbps' : ''}`.trim(),
    ext: fileExt, height: info.height, sizeBytes: h.size ?? info.sizeBytes, bitrateKbps: kind === 'audio' ? info.audioBitrateKbps : info.bitrateKbps,
    audioOnly: kind === 'audio', note: '直接交付原文件，保留原画质与音轨',
  }]
  return {
    platform: 'direct', url: h.finalUrl, title, artist: info.tags.artist, durationSec: info.durationSec,
    mediaKind: kind, hasVideo: info.hasVideo, hasAudio: info.hasAudio, width: info.width, height: info.height,
    container: info.container, videoCodec: info.videoCodec, audioCodec: info.audioCodec, bitrateKbps: info.bitrateKbps,
    sizeBytes: h.size ?? info.sizeBytes, formats, subtitles: [],
    capabilities: capsFor(kind, info.hasAudio, info.hasVideo, yes),
    musicAvailability: kind === 'audio' ? 'full' : undefined,
  }
}

// ---------- 抖音（复用已跑通原型的思路：作品 ID → 解析供应商 → CDN 候选地址） ----------
function walk(o: any, fn: (k: string, v: any) => void, k = '') {
  if (Array.isArray(o)) o.forEach(x => walk(x, fn, k))
  else if (o && typeof o === 'object') for (const [kk, v] of Object.entries(o)) { fn(kk, v); walk(v, fn, kk) }
}

async function resolveDouyin(url: string): Promise<Resolved> {
  // 先展开短链拿作品 ID
  let finalUrl = url
  try { const r = await fetch(url, { redirect: 'follow', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(12000) }); finalUrl = r.url; await r.body?.cancel() } catch { /* ignore */ }
  const awemeId = finalUrl.match(/(?:video|note)\/(\d{8,})/)?.[1] || finalUrl.match(/modal_id=(\d{8,})/)?.[1] || undefined
  if (!DOUYIN_PARSER_URL) {
    throw new MediaError('PROVIDER_NOT_CONFIGURED', '抖音解析供应商未配置', '在 .env 中设置 DOUYIN_PARSER_URL（如 BugPk 接口地址，含 {url} 占位），重启服务后重试')
  }
  const api = DOUYIN_PARSER_URL.replace('{url}', encodeURIComponent(url))
  const res = await fetch(api, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) }).catch(() => null)
  if (!res) throw new MediaError('PROVIDER_UNREACHABLE', '解析服务暂时无法访问', '请稍后重试')
  if (res.status === 429) throw new MediaError('RATE_LIMITED', '解析服务限流中', '请稍后重试')
  const json: any = await res.json().catch(() => null)
  if (!json) throw new MediaError('PROVIDER_BAD_RESPONSE', '解析服务返回了无法识别的数据', '请稍后重试，或检查供应商地址是否已迁移')
  // 通用提取：标题、封面、候选视频地址（按清晰度/码率排序）
  let title = '', cover = '', author = ''
  const cands: { url: string; height: number; bitrate: number }[] = []
  walk(json, (k, v) => {
    if (typeof v === 'string') {
      if (!title && /^(title|desc)$/i.test(k) && v.trim()) title = v.trim()
      if (!author && /^(nickname|author_name|author)$/i.test(k)) author = v
      if (!cover && /cover|pic|thumb/i.test(k) && /^https?:/.test(v)) cover = v
      if (/^https?:/.test(v) && (/\.mp4|video_id=|\/play\/|playwm|aweme\/v1\/play|douyinvod|bytevc/i.test(v)) && !/\.(jpe?g|png|webp|mp3)(\?|$)/i.test(v)) {
        cands.push({ url: v, height: 0, bitrate: 0 })
      }
    }
  })
  // 尝试读出 height/bitrate 信息
  walk(json, (_k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const u = Object.values(v).find(x => typeof x === 'string' && cands.some(c => c.url === x)) as string | undefined
      if (u) {
        const c = cands.find(c => c.url === u)!
        c.height = Number((v as any).height || (v as any).quality || 0) || c.height
        c.bitrate = Number((v as any).bit_rate || (v as any).bitrate || 0) || c.bitrate
      }
    }
  })
  const uniq = [...new Map(cands.map(c => [c.url, c])).values()]
    .map(c => ({ ...c, nowm: !/playwm/i.test(c.url) }))
    .sort((a, b) => Number(b.nowm) - Number(a.nowm) || b.height - a.height || b.bitrate - a.bitrate)
  if (!uniq.length) throw new MediaError('NO_CANDIDATE', '解析服务没有返回可下载的视频地址', '可能是图文作品或接口格式已变化，请稍后重试')
  return {
    platform: 'douyin', url, sourceId: awemeId, title: title || `抖音作品 ${awemeId || ''}`.trim(), artist: author, thumbnail: cover,
    durationSec: null, mediaKind: 'video', hasVideo: true, hasAudio: true, formats: [
      { id: 'nowm', label: '无水印 MP4（最高可用清晰度）', ext: 'mp4', noWatermark: uniq[0].nowm, height: uniq[0].height || null, note: '分辨率以实际下载文件为准' },
    ], subtitles: [], capabilities: capsFor('video', true, true, yes), platformMeta: { candidates: uniq.map(c => c.url) },
  }
}

// ---------- YouTube / Bilibili：yt-dlp ----------
/** 可选：用户自己导出的登录 Cookie 文件（Netscape 格式），用于需要登录才能访问的视频 */
function cookieArgs(): string[] {
  const p = process.env.YTDLP_COOKIES
  return p && fs.existsSync(p) ? ['--cookies', p] : []
}

/** 把 yt-dlp 的英文报错翻译成用户能理解的说明 */
function ytError(stderr: string, platform: Platform): MediaError {
  const line = stderr.split('\n').find(l => l.includes('ERROR')) || stderr.slice(-300)
  const name = PLATFORM_LABEL[platform]
  const hasCookies = cookieArgs().length > 0
  if (/HTTP Error 412|Precondition Failed/i.test(line)) {
    return new MediaError('PLATFORM_BLOCKED', `${name} 拒绝了服务器的请求（HTTP 412 访问限制）`,
      hasCookies ? '已使用登录 Cookie 仍被拒绝，可能是网络被临时限制，请稍后再试，或下载视频后上传文件' : '可以下载视频后直接上传文件；或导出你自己的登录 Cookie，在 .env 设置 YTDLP_COOKIES 后重试')
  }
  if (/login|sign in|cookies|members|premium|会员|登录/i.test(line)) {
    return new MediaError('LOGIN_REQUIRED', `该${name}视频需要登录才能访问`, hasCookies ? 'Cookie 可能已过期，请重新导出' : '导出你自己的登录 Cookie，在 .env 设置 YTDLP_COOKIES 后重试；或上传本地文件')
  }
  if (/HTTP Error 404|not exist|unavailable|removed|deleted/i.test(line)) {
    return new MediaError('LINK_GONE', `${name}视频不存在或已下架`, '请检查链接')
  }
  return new MediaError('PARSE_FAILED', '链接解析失败：' + line.replace(/^ERROR:\s*/, '').slice(0, 200), '请确认视频公开可访问，或改为上传文件')
}

function runYt(args: string[], opts: { signal?: AbortSignal; onLine?: (l: string) => void; timeoutMs?: number } = {}) {
  return new Promise<{ stdout: string; stderr: string; code: number }>((resolve, reject) => {
    const p = spawn(ytdlp(), [...cookieArgs(), ...args], { windowsHide: true })
    let stdout = '', stderr = '', buf = ''
    p.stdout.on('data', d => {
      stdout += d; buf += d
      const lines = buf.split(/\r?\n/); buf = lines.pop() || ''
      lines.forEach(l => opts.onLine?.(l))
    })
    p.stderr.on('data', d => { stderr += d })
    const onAbort = () => p.kill('SIGKILL')
    opts.signal?.addEventListener('abort', onAbort)
    const t = opts.timeoutMs ? setTimeout(() => p.kill('SIGKILL'), opts.timeoutMs) : null
    p.on('error', reject)
    p.on('close', code => { if (t) clearTimeout(t); opts.signal?.removeEventListener('abort', onAbort); resolve({ stdout, stderr, code: code ?? -1 }) })
  })
}

const LANG_LABEL = (l: string) => ({ 'zh-Hans': '简体中文', 'zh-CN': '简体中文', zh: '中文', 'zh-Hant': '繁體中文', 'zh-TW': '繁體中文', en: 'English', ja: '日本語', ko: '한국어', 'ai-zh': '中文（AI）' } as any)[l] || l

async function resolveYtDlp(url: string, platform: Platform): Promise<Resolved> {
  if (!ytdlp()) {
    throw new MediaError('YTDLP_MISSING', `服务器未安装 yt-dlp，暂时无法解析 ${PLATFORM_LABEL[platform]} 链接`, '安装 yt-dlp（或在 .env 设置 YTDLP_PATH）后重启服务；也可以上传本地文件')
  }
  const r = await runYt(['-J', '--no-playlist', '--no-warnings', url], { timeoutMs: 60000 })
  if (r.code !== 0) throw ytError(r.stderr, platform)
  const j = JSON.parse(r.stdout)
  const fmts: any[] = j.formats || []
  const heights = [...new Set(fmts.filter(f => f.vcodec && f.vcodec !== 'none' && f.height).map(f => f.height as number))].sort((a, b) => b - a)
  const bestAudio = fmts.filter(f => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none')).sort((a, b) => (b.abr || 0) - (a.abr || 0))[0]
  const hasVideo = heights.length > 0
  const hasAudio = !!bestAudio || fmts.some(f => f.acodec && f.acodec !== 'none')
  const dur = j.duration ?? null
  const sizeFor = (h: number) => {
    const v = fmts.filter(f => f.height === h && f.vcodec !== 'none').sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0]
    const vs = v?.filesize || v?.filesize_approx || (v?.tbr && dur ? v.tbr * 125 * dur : null)
    const as = bestAudio?.filesize || bestAudio?.filesize_approx || (bestAudio?.abr && dur ? bestAudio.abr * 125 * dur : 0)
    return vs ? Math.round(vs + (as || 0)) : null
  }
  const formats: FormatOption[] = heights.slice(0, 6).map(h => ({ id: `h${h}`, label: `MP4 ${h}p`, ext: 'mp4', height: h, sizeBytes: sizeFor(h), noWatermark: true }))
  if (bestAudio) formats.push({ id: 'audio', label: `仅音频 ${Math.round(bestAudio.abr || 0) || ''} kbps`.trim(), ext: bestAudio.ext === 'webm' ? 'webm' : 'm4a', audioOnly: true, bitrateKbps: Math.round(bestAudio.abr || 0) || null, sizeBytes: bestAudio.filesize || bestAudio.filesize_approx || null })
  const subtitles: SubtitleTrack[] = []
  for (const [lang] of Object.entries(j.subtitles || {})) if (lang !== 'live_chat' && lang !== 'danmaku') subtitles.push({ id: `p:${lang}`, lang, label: LANG_LABEL(lang), source: 'platform' })
  for (const [lang] of Object.entries(j.automatic_captions || {})) {
    if (/^(zh-Hans|zh-Hant|zh|en|ja|ko)$/.test(lang) || lang.endsWith('-orig')) subtitles.push({ id: `a:${lang}`, lang: lang.replace(/-orig$/, ''), label: LANG_LABEL(lang.replace(/-orig$/, '')) + '（自动）', source: 'platform-auto' })
  }
  const kind: MediaKind = hasVideo ? 'video' : 'audio'
  return {
    platform, url: j.webpage_url || url, sourceId: j.id, title: j.title || '未命名视频', artist: j.uploader || j.channel,
    thumbnail: j.thumbnail, durationSec: dur, mediaKind: kind, hasVideo, hasAudio,
    width: j.width ?? null, height: j.height ?? heights[0] ?? null, formats, subtitles,
    capabilities: capsFor(kind, hasAudio || subtitles.length > 0, hasVideo, yes, {
      summarize: hasAudio || subtitles.length ? yes : no('无音轨也无字幕'),
    }),
  }
}

// ---------- Bilibili 公开投稿的备用解析器 ----------
type BiliStream = { width: number; height: number; url: string; quality: number; codec: string }
type BiliVideo = { id: string; title: string; artist?: string; thumbnail?: string; durationSec?: number; video: BiliStream[]; audio: BiliStream[] }
const exec = promisify(execFile)
const yuttoScript = fileURLToPath(new URL('./bilibili_yutto.py', import.meta.url))

function biliUpload(url: string) {
  const parsed = new URL(url)
  if (!['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'].includes(parsed.hostname)) return null
  const match = /^\/video\/(BV[0-9A-Za-z]{10})\/?$/.exec(parsed.pathname)
  const part = Number(parsed.searchParams.get('p') ?? 1)
  return match && Number.isSafeInteger(part) && part > 0 ? { id: match[1], part } : null
}

async function yuttoInfo(id: string, part: number, signal?: AbortSignal): Promise<BiliVideo> {
  const python = process.env.YUTTO_PYTHON
  if (!python) throw new MediaError('YUTTO_MISSING', '备用解析器未配置')
  const { stdout } = await exec(python, ['-I', '-X', 'utf8', yuttoScript, id, String(part)], {
    encoding: 'utf8', timeout: 20_000, maxBuffer: 512_000, windowsHide: true, signal,
  })
  return JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!)
}

async function resolveBilibili(url: string): Promise<Resolved> {
  try {
    return { ...await resolveYtDlp(url, 'bilibili'), platformMeta: { provider: 'yt-dlp' } }
  } catch (err) {
    const video = biliUpload(url)
    if (!video || !process.env.YUTTO_PYTHON || !(err instanceof MediaError) ||
        !['PLATFORM_BLOCKED', 'YTDLP_MISSING'].includes(err.code)) throw err

    const result = await yuttoInfo(video.id, video.part).catch(() => null)
    if (!result || !result.video.length) {
      throw new MediaError(err.code, 'Bilibili 暂未返回可用的视频流', '请先在 B 站打开该视频确认可播放，再重试链接，或上传本地文件')
    }
    const sizes = [...result.video].sort((a, b) => b.height - a.height)
    const heights = [...new Set(sizes.map(stream => stream.height))]
    const formats: FormatOption[] = heights.slice(0, 6).map(height => ({
      id: `h${height}`, label: `MP4 ${height}p`, ext: 'mp4', height,
    }))
    const hasAudio = result.audio.length > 0
    if (hasAudio) formats.push({ id: 'audio', label: '仅音频', ext: 'm4a', audioOnly: true })
    return {
      platform: 'bilibili', url: `https://www.bilibili.com/video/${result.id}/?p=${video.part}`,
      sourceId: video.part === 1 ? result.id : `${result.id}:p${video.part}`,
      title: result.title, artist: result.artist, thumbnail: result.thumbnail,
      durationSec: result.durationSec ?? null, mediaKind: 'video', hasVideo: true, hasAudio,
      width: sizes[0].width, height: sizes[0].height, formats, subtitles: [],
      capabilities: capsFor('video', hasAudio, true, yes), platformMeta: { provider: 'yutto' },
    }
  }
}

export async function downloadBilibili(url: string, formatId: string, base: string, ctx: DownloadCtx): Promise<string> {
  const request = biliUpload(url)
  if (!request) throw new MediaError('BAD_FORMAT', '备用解析器只支持 Bilibili 公开投稿链接')
  const info = await yuttoInfo(request.id, request.part, ctx.signal).catch(() => {
    if (ctx.signal.aborted) throw new MediaError('CANCELED', '已取消')
    throw new MediaError('DOWNLOAD_FAILED', 'Bilibili 暂未返回可用的视频流', '请重试或上传本地文件')
  })
  const headers = { referer: 'https://www.bilibili.com/' }
  const audio = [...info.audio].sort((a, b) => b.quality - a.quality)[0]
  if (formatId === 'audio') {
    if (!audio) throw new MediaError('NO_AUDIO', '该素材没有可用音轨')
    const out = base + '.m4a'
    await httpDownload(audio.url, out, ctx, headers)
    return out
  }

  const wanted = /^h(\d+)$/.exec(formatId)
  const video = info.video.filter(stream => !wanted || stream.height === Number(wanted[1]))
    .sort((a, b) => b.height - a.height || Number(b.codec === 'avc') - Number(a.codec === 'avc'))[0]
  if (!video) throw new MediaError('BAD_FORMAT', '该清晰度当前不可用', '请重新解析素材并选择其他清晰度')
  const out = base + '.mp4'
  if (!audio) {
    await httpDownload(video.url, out, ctx, headers)
    return out
  }
  const picture = base + '.video.m4s', sound = base + '.audio.m4s', merged = base + '.mux.mp4'
  try {
    await httpDownload(video.url, picture, { ...ctx, onProgress: p => ctx.onProgress(p === null ? null : p * 0.8) }, headers)
    await httpDownload(audio.url, sound, { ...ctx, onProgress: p => ctx.onProgress(p === null ? null : 0.8 + p * 0.19) }, headers)
    await ffmpeg(['-i', picture, '-i', sound, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-movflags', '+faststart', merged], { signal: ctx.signal })
    fs.renameSync(merged, out)
    return out
  } finally {
    for (const file of [picture, sound, merged]) fs.rmSync(file, { force: true })
  }
}

// ---------- 下载 ----------
export interface DownloadCtx { signal: AbortSignal; onProgress: (p: number | null, msg?: string) => void }

export async function httpDownload(url: string, out: string, ctx: DownloadCtx, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers: { 'user-agent': UA, ...headers }, redirect: 'follow', signal: ctx.signal })
  if (res.status === 403 || res.status === 404 || res.status === 410) throw new MediaError('LINK_EXPIRED', `源地址已失效（HTTP ${res.status}）`, '重新解析链接后重试')
  if (!res.ok || !res.body) throw new MediaError('DOWNLOAD_FAILED', `下载失败（HTTP ${res.status}）`, '请稍后重试')
  const total = Number(res.headers.get('content-length')) || 0
  let got = 0
  const part = out + '.part'
  const body = Readable.fromWeb(res.body as any)
  body.on('data', (c: Buffer) => { got += c.length; ctx.onProgress(total ? got / total : null, total ? undefined : `已下载 ${(got / 1048576).toFixed(1)} MB`) })
  try {
    await pipeline(body, fs.createWriteStream(part))
  } catch (e) {
    fs.rmSync(part, { force: true })
    if (ctx.signal.aborted) throw new MediaError('CANCELED', '已取消')
    throw new MediaError('DOWNLOAD_INTERRUPTED', '下载中断', '可重试')
  }
  if (total && got < total) { fs.rmSync(part, { force: true }); throw new MediaError('DOWNLOAD_INTERRUPTED', '下载未完成（文件不完整）', '可重试') }
  fs.renameSync(part, out) // 只有完整写入的文件才会出现（AC-26）
}

export async function downloadDouyin(candidates: string[], out: string, ctx: DownloadCtx) {
  let last: any
  for (const u of candidates) {
    try { await httpDownload(u, out, ctx, { referer: 'https://www.douyin.com/' }); return } catch (e: any) {
      if (e?.code === 'CANCELED') throw e
      last = e
      ctx.onProgress(null, '当前地址失败，尝试备用地址…')
    }
  }
  throw last || new MediaError('DOWNLOAD_FAILED', '所有候选地址均下载失败', '重新解析后再试')
}

export async function downloadYtDlp(url: string, formatId: string, outBase: string, ctx: DownloadCtx): Promise<string> {
  if (!ytdlp()) throw new MediaError('YTDLP_MISSING', '服务器未安装 yt-dlp')
  let fmt = 'bv*+ba/b'
  const args = ['--no-playlist', '--newline', '--no-warnings', '--ffmpeg-location', FFMPEG, '-o', outBase + '.%(ext)s']
  if (formatId === 'audio') fmt = 'ba/b'
  else if (/^h\d+$/.test(formatId)) { const h = formatId.slice(1); fmt = `bv*[height<=${h}][ext=mp4]+ba[ext=m4a]/bv*[height<=${h}]+ba/b[height<=${h}]` }
  args.push('-f', fmt)
  if (formatId !== 'audio') args.push('--merge-output-format', 'mp4')
  args.push(url)
  const r = await runYt(args, {
    signal: ctx.signal,
    onLine: l => { const m = l.match(/\[download\]\s+([\d.]+)%/); if (m) ctx.onProgress(Number(m[1]) / 100) },
  })
  if (ctx.signal.aborted) throw new MediaError('CANCELED', '已取消')
  if (r.code !== 0) throw new MediaError('DOWNLOAD_FAILED', '下载失败：' + (r.stderr.split('\n').find(l => l.includes('ERROR')) || '').slice(0, 200), '可重试')
  const dir = path.dirname(outBase), base = path.basename(outBase)
  const f = fs.readdirSync(dir).find(n => n.startsWith(base + '.') && !n.endsWith('.part') && !n.endsWith('.ytdl'))
  if (!f) throw new MediaError('DOWNLOAD_FAILED', '下载完成但未找到输出文件')
  return path.join(dir, f)
}

export async function fetchPlatformSubtitle(url: string, track: SubtitleTrack, signal?: AbortSignal): Promise<string> {
  if (!ytdlp()) throw new MediaError('YTDLP_MISSING', '服务器未安装 yt-dlp')
  const lang = track.id.slice(2)
  const base = path.join(TMP_DIR, `sub_${Date.now()}_${Math.random().toString(36).slice(2)}`)
  const args = ['--skip-download', '--no-playlist', '--no-warnings', '--sub-langs', lang, '--sub-format', 'vtt/srt/best', '-o', base + '.%(ext)s']
  args.push(track.source === 'platform' ? '--write-subs' : '--write-auto-subs', url)
  const r = await runYt(args, { signal, timeoutMs: 120000 })
  const dir = path.dirname(base), b = path.basename(base)
  const f = fs.readdirSync(dir).find(n => n.startsWith(b) && /\.(vtt|srt|json)$/.test(n))
  if (r.code !== 0 || !f) throw new MediaError('SUBTITLE_FAILED', '字幕获取失败')
  return path.join(dir, f)
}

// ---------- 字幕解析 ----------
const tc = (s: string) => {
  const m = s.trim().replace(',', '.').match(/(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?/)
  if (!m) return NaN
  return ((Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000) + Number((m[4] || '0').padEnd(3, '0'))
}

export function parseSubtitle(text: string): Segment[] {
  const raw = text.replace(/^﻿/, '')
  // Bilibili JSON 字幕
  if (raw.trim().startsWith('{')) {
    try {
      const j = JSON.parse(raw)
      const body = j.body || j.events || []
      const segs = body.map((x: any) => ({ start: Math.round((x.from ?? x.tStartMs / 1000) * 1000), end: Math.round((x.to ?? (x.tStartMs + (x.dDurationMs || 0)) / 1000) * 1000), text: x.content ?? (x.segs || []).map((s: any) => s.utf8).join('') }))
      return finalize(segs)
    } catch { /* fallthrough */ }
  }
  const blocks = raw.replace(/\r/g, '').split(/\n{2,}/)
  const segs: { start: number; end: number; text: string }[] = []
  for (const b of blocks) {
    const lines = b.split('\n')
    const ti = lines.findIndex(l => l.includes('-->'))
    if (ti < 0) continue
    const [a, z] = lines[ti].split('-->')
    const start = tc(a), end = tc(z.split(' ').filter(Boolean)[0] || '')
    const txt = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
    if (!isNaN(start) && !isNaN(end) && txt) segs.push({ start, end, text: txt })
  }
  return finalize(segs)
}

function finalize(segs: { start: number; end: number; text: string }[]): Segment[] {
  segs.sort((a, b) => a.start - b.start)
  // YouTube 自动字幕常有滚动重复：去掉与上一条相同或被包含的前缀
  const out: { start: number; end: number; text: string }[] = []
  for (const s of segs) {
    const prev = out[out.length - 1]
    if (prev && (prev.text === s.text)) { prev.end = Math.max(prev.end, s.end); continue }
    if (prev && s.text.startsWith(prev.text) && s.start - prev.start < 10000) { prev.text = s.text; prev.end = Math.max(prev.end, s.end); continue }
    if (prev && prev.text.endsWith(s.text)) continue
    out.push({ ...s })
  }
  // 时间戳单调
  let last = 0
  return out.map((s, i) => { const start = Math.max(s.start, last); const end = Math.max(s.end, start); last = start; return { i, start, end, text: s.text } })
}
