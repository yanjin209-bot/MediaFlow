// 任务系统：幂等提交、分阶段状态、取消 / 重试、产物挂到原素材（FR-07、FR-12、FR-16、FR-19、第 9 节）
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { db, save, id, now, type STask, type SMaterial, type SFile } from './db.ts'
import { FILES_DIR, FILE_TTL_HOURS, TMP_DIR, exists } from './config.ts'
import { MediaError, probe, ffmpeg, planConvert, MIME, AUDIO_OUT, VIDEO_OUT, EXTRACT_OUT } from './media.ts'
import { downloadBilibili, downloadDouyin, downloadYtDlp, httpDownload, fetchPlatformSubtitle, parseSubtitle } from './sources.ts'
import { summarize } from './summary.ts'
import { transcribe } from './asr.ts'
import { translateSegments, buildMindMap, buildArticle } from './derive.ts'
import type { TaskType, Transcript } from '../shared/types.ts'

const controllers = new Map<string, AbortController>()
const queue: string[] = []
let active = 0
const CONCURRENCY = 2

const STAGE_LABEL: Record<string, string> = {
  queued: '排队中', fetching: '获取源文件', downloading: '下载中', verifying: '校验文件', converting: '转换中', remuxing: '换封装中',
  parsing: '解析中', transcribing: '转写中', summarizing: '总结中', watermark: '去除水印中',
  translating: '翻译中', mapping: '生成思维导图', writing: '撰写图文',
  done: '已完成', partial: '部分完成', failed: '失败', canceled: '已取消',
}

function stableKey(materialId: string, type: string, params: any) {
  const keys = Object.keys(params || {}).sort()
  return crypto.createHash('sha1').update(materialId + '|' + type + '|' + JSON.stringify(params, keys)).digest('hex')
}

export function update(t: STask, patch: Partial<STask>) {
  Object.assign(t, patch, { updatedAt: now() })
  if (patch.stage) t.stageLabel = STAGE_LABEL[patch.stage] || patch.stage
  save()
}

/** 幂等提交：同一素材、同一操作、同一参数，在执行中时只保留一个任务（AC-04、FR-19） */
export function submit(owner: string, m: SMaterial, type: TaskType, params: Record<string, unknown>): { task: STask; reused: boolean } {
  const idemKey = stableKey(m.id, type, params)
  const existing = db.tasks.find(t => t.owner === owner && t.idemKey === idemKey && (t.status === 'queued' || t.status === 'running'))
  if (existing) return { task: existing, reused: true }
  const t: STask = {
    id: id('task'), owner, idemKey, materialId: m.id, type, params, status: 'queued', stage: 'queued', stageLabel: STAGE_LABEL.queued,
    progress: null, attempts: 1, outputFileIds: [], createdAt: now(), updatedAt: now(),
  }
  db.tasks.unshift(t)
  save()
  enqueue(t.id)
  return { task: t, reused: false }
}

export function enqueue(taskId: string) { queue.push(taskId); pump() }

function pump() {
  while (active < CONCURRENCY && queue.length) {
    const tid = queue.shift()!
    const t = db.tasks.find(x => x.id === tid)
    if (!t || t.status !== 'queued') continue
    active++
    runTask(t).finally(() => { active--; pump() })
  }
}

export function cancel(t: STask) {
  if (t.status === 'queued') { update(t, { status: 'canceled', stage: 'canceled', progress: null }); return }
  controllers.get(t.id)?.abort()
}

export function retry(t: STask) {
  if (t.status === 'queued' || t.status === 'running') return t
  // 部分完成的总结保留 transcriptId，仅重试摘要阶段（AC-05）
  update(t, { status: 'queued', stage: 'queued', progress: null, error: undefined, message: undefined, attempts: t.attempts + 1 })
  enqueue(t.id)
  return t
}

/** 服务重启时，把中断的任务标记为失败（可重试），刷新后状态与服务端一致 */
export function recoverOnBoot() {
  for (const t of db.tasks) {
    if (t.status === 'running' || t.status === 'queued') {
      if (t.status === 'queued') { queue.push(t.id); continue }
      t.status = t.type === 'summarize' && t.transcriptId ? 'partial' : 'failed'
      t.stage = t.status; t.stageLabel = STAGE_LABEL[t.status]
      t.error = { code: 'INTERRUPTED', message: '服务重启导致任务中断', recover: '点击重试' }
    }
  }
  save(); pump()
}

// ---------- 文件 ----------
const safeName = (s: string) => (s || 'file').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'file'

export async function registerFile(owner: string, m: SMaterial, filePath: string, opts: { taskId?: string; role: 'original' | 'output'; name: string; info?: Awaited<ReturnType<typeof probe>> }): Promise<SFile> {
  const ext = path.extname(filePath).slice(1).toLowerCase()
  const stat = fs.statSync(filePath)
  const info = opts.info ?? (['vtt', 'srt', 'jpg', 'json'].includes(ext) ? null : await probe(filePath))
  const f: SFile = {
    id: id('file'), owner, materialId: m.id, taskId: opts.taskId, name: `${safeName(opts.name)}.${ext}`, ext, mime: MIME[ext] || 'application/octet-stream',
    sizeBytes: stat.size, kind: info ? (info.hasVideo ? 'video' : 'audio') : ext === 'jpg' ? 'image' : 'subtitle', role: opts.role,
    durationSec: info?.durationSec ?? null, width: info?.width ?? null, height: info?.height ?? null,
    videoCodec: info?.videoCodec ?? null, audioCodec: info?.audioCodec ?? null,
    bitrateKbps: info ? (info.hasVideo ? info.bitrateKbps : info.audioBitrateKbps ?? info.bitrateKbps) : null,
    expiresAt: opts.role === 'output' ? new Date(Date.now() + FILE_TTL_HOURS * 3600_000).toISOString() : null,
    createdAt: now(), path: filePath,
  }
  db.files.push(f)
  save()
  return f
}

/** 确保素材有本地源文件；链接素材会先按默认清晰度获取（下载、转换、去水印共享） */
async function ensureLocal(t: STask, m: SMaterial, signal: AbortSignal, allowAudioOnly = false): Promise<SFile> {
  const f = m.localFileId ? db.files.find(x => x.id === m.localFileId) : null
  if (f && exists(f.path)) return f
  if (m.sourceType === 'upload') throw new MediaError('SOURCE_MISSING', '源文件已被清理', '请重新上传')
  update(t, { stage: 'fetching', progress: null })
  const base = path.join(FILES_DIR, id('src'))
  let out: string
  const onProgress = (p: number | null, msg?: string) => update(t, { progress: p, message: msg })
  if (m.platform === 'douyin') { out = base + '.mp4'; await downloadDouyin(m.platformMeta?.candidates || [], out, { signal, onProgress }) }
  else if (m.platform === 'youtube' || m.platform === 'bilibili') {
    const best = m.formats.find(x => !x.audioOnly)
    const download = m.platformMeta?.provider === 'yutto' ? downloadBilibili : downloadYtDlp
    out = await download(m.url!, allowAudioOnly && !m.hasVideo ? 'audio' : best?.id || 'audio', base, { signal, onProgress })
  } else {
    const ext = m.formats[0]?.ext || (m.mediaKind === 'audio' ? 'mp3' : 'mp4')
    out = `${base}.${ext}`
    await httpDownload(m.url!, out, { signal, onProgress })
  }
  update(t, { stage: 'verifying', progress: null })
  const file = await registerFile(t.owner, m, out, { role: 'original', name: m.title })
  m.localFileId = file.id
  // 用实际文件信息更新素材（如抖音分辨率以实际文件为准）
  const info = await probe(out)
  Object.assign(m, { durationSec: info.durationSec ?? m.durationSec, width: info.width, height: info.height, hasAudio: info.hasAudio, hasVideo: info.hasVideo, videoCodec: info.videoCodec, audioCodec: info.audioCodec, container: info.container, updatedAt: now() })
  save()
  return file
}

// ---------- 执行 ----------
async function runTask(t: STask) {
  const m = db.materials.find(x => x.id === t.materialId)
  if (!m) { update(t, { status: 'failed', stage: 'failed', error: { code: 'NO_MATERIAL', message: '素材已删除' } }); return }
  const ac = new AbortController()
  controllers.set(t.id, ac)
  update(t, { status: 'running', progress: null, error: undefined })
  try {
    if (t.type === 'download') await doDownload(t, m, ac.signal)
    else if (t.type === 'convert' || t.type === 'extract_audio') await doConvert(t, m, ac.signal)
    else if (t.type === 'watermark') await doWatermark(t, m, ac.signal)
    else if (t.type === 'summarize') await doSummarize(t, m, ac.signal)
    else if (t.type === 'transcribe') await doTranscribe(t, m, ac.signal)
    else if (t.type === 'translate') await doTranslate(t, m, ac.signal)
    else if (t.type === 'mindmap') await doMindMap(t, m, ac.signal)
    else if (t.type === 'article') await doArticle(t, m, ac.signal)
    if ((t.status as string) === 'running') update(t, { status: 'done', stage: 'done', progress: 1 })
  } catch (e: any) {
    const err = e instanceof MediaError ? { code: e.code, message: e.message, recover: e.recover } : { code: 'INTERNAL', message: String(e?.message || e).slice(0, 300), recover: '可重试' }
    if (ac.signal.aborted || err.code === 'CANCELED') update(t, { status: 'canceled', stage: 'canceled', progress: null, error: undefined })
    else if (t.type === 'summarize' && t.transcriptId) update(t, { status: 'partial', stage: 'partial', progress: null, error: err })
    else update(t, { status: 'failed', stage: 'failed', progress: null, error: err })
  } finally {
    controllers.delete(t.id)
  }
}

async function doDownload(t: STask, m: SMaterial, signal: AbortSignal) {
  const formatId = String(t.params.formatId || m.formats[0]?.id || 'original')
  const fmt = m.formats.find(f => f.id === formatId)
  if (!m.capabilities.download.ok) throw new MediaError('NOT_DOWNLOADABLE', m.capabilities.download.reason || '该素材不可下载')
  // 原文件可直接交付时立即提供（FR-12）
  const isDefault = formatId === 'original' || formatId === 'nowm' || (fmt && !fmt.audioOnly && m.formats.filter(f => !f.audioOnly)[0]?.id === formatId)
  if (isDefault || m.sourceType === 'upload') {
    const src = await ensureLocal(t, m, signal)
    t.outputFileIds = [src.id]
    // 原文件也设置下载到期时间
    src.expiresAt = null
    save()
    return
  }
  // 其他清晰度 / 仅音频：单独下载
  if (m.platform !== 'youtube' && m.platform !== 'bilibili') throw new MediaError('BAD_FORMAT', '该来源不支持所选格式')
  update(t, { stage: 'downloading', progress: 0 })
  const download = m.platformMeta?.provider === 'yutto' ? downloadBilibili : downloadYtDlp
  const out = await download(m.url!, formatId, path.join(FILES_DIR, id('dl')), { signal, onProgress: (p, msg) => update(t, { progress: p, message: msg }) })
  update(t, { stage: 'verifying', progress: null })
  const f = await registerFile(t.owner, m, out, { taskId: t.id, role: 'output', name: `${m.title}${fmt?.height ? ` ${fmt.height}p` : ''}` })
  t.outputFileIds = [f.id]
}

async function doConvert(t: STask, m: SMaterial, signal: AbortSignal) {
  const target = String(t.params.target || '')
  const allowed: readonly string[] = t.type === 'extract_audio' ? EXTRACT_OUT : [...VIDEO_OUT, ...AUDIO_OUT]
  if (!allowed.includes(target)) throw new MediaError('BAD_TARGET', `不支持输出 ${target}`)
  const srcFile = t.params.fileId ? db.files.find(f => f.id === t.params.fileId && f.owner === t.owner) : await ensureLocal(t, m, signal, true)
  if (!srcFile || !exists(srcFile.path)) throw new MediaError('SOURCE_MISSING', '源文件不存在或已过期', '请重新获取源文件')
  const info = await probe(srcFile.path)
  if (t.type === 'extract_audio' && !info.hasAudio) throw new MediaError('NO_AUDIO', '视频没有音轨，无法提取', '请选择带声音的视频')
  const outPath = path.join(FILES_DIR, `${id('out')}.${target}`)
  const plan = planConvert(srcFile.path, info, target, { height: (t.params.height as number) || null, bitrateKbps: (t.params.bitrateKbps as number) || null }, outPath)
  update(t, { stage: plan.mode === 'remux' ? 'remuxing' : 'converting', progress: 0, message: plan.summary })
  await ffmpeg(plan.args, { durationSec: info.durationSec, signal, onProgress: p => update(t, { progress: p }) })
  update(t, { stage: 'verifying', progress: null })
  // 完成后核对实际格式与时长
  const outInfo = await probe(outPath).catch(() => null)
  if (!outInfo) { fs.rmSync(outPath, { force: true }); throw new MediaError('VERIFY_FAILED', '输出文件校验失败', '可重试') }
  const expectFmt: Record<string, RegExp> = { mp4: /mp4|mov/, webm: /webm|matroska/, mp3: /mp3/, wav: /wav/, m4a: /mp4|mov|m4a/, flac: /flac/ }
  if (!expectFmt[target].test(outInfo.container || '')) { fs.rmSync(outPath, { force: true }); throw new MediaError('VERIFY_FAILED', `输出容器与目标不一致（${outInfo.container}）`) }
  if (info.durationSec && outInfo.durationSec && Math.abs(info.durationSec - outInfo.durationSec) > Math.max(1.5, info.durationSec * 0.02)) {
    fs.rmSync(outPath, { force: true }); throw new MediaError('VERIFY_FAILED', `输出时长与源不一致（${outInfo.durationSec.toFixed(1)}s / ${info.durationSec.toFixed(1)}s）`, '可重试')
  }
  const suffix = t.params.height ? ` ${t.params.height}p` : t.params.bitrateKbps ? ` ${t.params.bitrateKbps}k` : ''
  const f = await registerFile(t.owner, m, outPath, { taskId: t.id, role: 'output', name: `${m.title}${suffix}` })
  t.outputFileIds = [f.id]
  t.message = plan.summary
}

export function delogoFilter(info: { width: number | null; height: number | null; rotation: number }, r: { x: number; y: number; w: number; h: number }) {
  // 选区按显示画面比例给出（0~1）
  const portrait = Math.abs(info.rotation) % 180 === 90
  const W = (portrait ? info.height : info.width) || 0, H = (portrait ? info.width : info.height) || 0
  if (!W || !H) throw new MediaError('NO_VIDEO', '无法读取画面尺寸')
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  const x = clamp(Math.round(r.x * W), 1, W - 4), y = clamp(Math.round(r.y * H), 1, H - 4)
  const w = clamp(Math.round(r.w * W), 2, W - x - 2), h = clamp(Math.round(r.h * H), 2, H - y - 2)
  return `delogo=x=${x}:y=${y}:w=${w}:h=${h}`
}

async function doWatermark(t: STask, m: SMaterial, signal: AbortSignal) {
  const r = t.params as any
  if (![r.x, r.y, r.w, r.h].every((v: any) => typeof v === 'number' && v >= 0 && v <= 1) || r.w < 0.005 || r.h < 0.005) throw new MediaError('BAD_REGION', '水印选区无效', '请重新框选')
  const src = await ensureLocal(t, m, signal)
  const info = await probe(src.path)
  if (!info.hasVideo) throw new MediaError('NO_VIDEO', '该素材没有视频画面')
  const outPath = path.join(FILES_DIR, `${id('wm')}.mp4`)
  update(t, { stage: 'watermark', progress: 0, message: '固定区域局部修补，音轨原样保留' })
  const args = ['-i', src.path, '-map', '0:v:0', '-map', '0:a:0?', '-vf', delogoFilter(info, r), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', outPath]
  await ffmpeg(args, { durationSec: info.durationSec, signal, onProgress: p => update(t, { progress: p }) })
  update(t, { stage: 'verifying', progress: null })
  const f = await registerFile(t.owner, m, outPath, { taskId: t.id, role: 'output', name: `${m.title} 去水印` })
  t.outputFileIds = [f.id]
}

// ---------- 总结 ----------
function pickTrack(m: SMaterial) {
  const order = (s: string) => ({ upload: 0, platform: 1, asr: 2, 'platform-auto': 3 } as any)[s] ?? 9
  const langScore = (l: string) => (/^zh/.test(l) ? 0 : /^en/.test(l) ? 1 : 2)
  return [...m.subtitles].sort((a, b) => order(a.source) - order(b.source) || langScore(a.lang) - langScore(b.lang))[0]
}

/** 语音识别：确保有本地源文件 → 转写 → 保存为一条「语音识别」字幕轨（已有则复用） */
async function asrTranscript(t: STask, m: SMaterial, signal: AbortSignal) {
  const existing = db.transcripts.find(x => x.materialId === m.id && x.source === 'asr')
  if (existing) return existing
  const src = await ensureLocal(t, m, signal, true)
  update(t, { stage: 'transcribing', progress: null, message: '没有可用字幕，正在语音识别' })
  const r = await transcribe(src.path, { signal, onProgress: (p, msg) => update(t, { progress: p, ...(msg ? { message: msg } : {}) }) })
  const trackId = `asr:${id('s')}`
  const tr = { id: id('tr'), owner: t.owner, materialId: m.id, trackId, source: 'asr' as const, lang: r.language, segments: r.segments, engine: r.engine, createdAt: now() }
  db.transcripts.push(tr as any)
  m.subtitles = [...m.subtitles.filter(s => s.source !== 'asr'), { id: trackId, lang: r.language, label: `语音识别（${r.engine}）`, source: 'asr' }]
  save()
  return tr
}

async function doTranscribe(t: STask, m: SMaterial, signal: AbortSignal) {
  if (!m.hasAudio) throw new MediaError('NO_SPEECH', '素材没有音轨，无法进行语音识别')
  if (t.params.force) {
    db.transcripts = db.transcripts.filter(x => !(x.materialId === m.id && x.source === 'asr'))
  }
  const tr = await asrTranscript(t, m, signal)
  update(t, { transcriptId: tr.id, message: `语音转写完成，共 ${tr.segments.length} 段` })
}

async function doSummarize(t: STask, m: SMaterial, signal: AbortSignal) {
  const lang = String(t.params.lang || 'zh-CN')
  let tr = t.transcriptId ? db.transcripts.find(x => x.id === t.transcriptId) : undefined
  if (!tr) {
    update(t, { stage: 'parsing', progress: null, message: '读取元信息与可用字幕' })
    const track = (t.params.trackId && m.subtitles.find(s => s.id === t.params.trackId)) || pickTrack(m)
    if (track) {
      tr = await transcriptForTrack(t.owner, m, track.id, signal) as any
      update(t, { transcriptId: tr!.id, message: `已复用${track.source === 'upload' ? '上传' : '平台'}字幕「${track.label}」，跳过语音识别` })
    } else {
      if (!m.hasAudio) throw new MediaError('NO_SPEECH', '素材没有音轨也没有字幕，无法生成文字结果')
      tr = await asrTranscript(t, m, signal) as any
      update(t, { transcriptId: tr!.id, message: `语音转写完成，共 ${tr!.segments.length} 段` })
    }
  }
  if (!tr) throw new MediaError('NO_TRANSCRIPT', '没有可用原文')
  update(t, { stage: 'summarizing', progress: null, message: '生成概览、要点与章节' })
  const r = await summarize(tr.segments, lang, m.durationSec ? m.durationSec * 1000 : null, signal, (t.params.provider as string) || null)
  const s = { id: id('sum'), owner: t.owner, materialId: m.id, transcriptId: tr.id, lang, ...r, createdAt: now() }
  db.summaries.unshift(s)
  update(t, { summaryId: s.id, message: undefined })
}

export function transcriptFromUpload(owner: string, m: SMaterial, filePath: string, label: string): Transcript {
  const segs = parseSubtitle(fs.readFileSync(filePath, 'utf8'))
  if (!segs.length) throw new MediaError('EMPTY_SUBTITLE', '没有在字幕文件中解析到带时间轴的文本', '请上传 SRT 或 VTT 格式字幕')
  const trackId = `u:${id('s')}`
  m.subtitles = [{ id: trackId, lang: 'und', label, source: 'upload' }, ...m.subtitles.filter(s => s.source !== 'upload')]
  m.subtitlePaths = { ...(m.subtitlePaths || {}), [trackId]: filePath }
  m.capabilities.summarize = { ok: true }
  const tr = { id: id('tr'), owner, materialId: m.id, trackId, source: 'upload' as const, lang: 'und', segments: segs, createdAt: now() }
  db.transcripts.push(tr as any)
  save()
  return tr
}

/** 读取指定字幕轨为带时轴原文（已有则复用） */
export async function transcriptForTrack(owner: string, m: SMaterial, trackId: string, signal?: AbortSignal) {
  const existing = db.transcripts.find(t => t.materialId === m.id && (t as any).trackId === trackId)
  if (existing) return existing
  const track = m.subtitles.find(s => s.id === trackId)
  if (!track) throw new MediaError('NO_TRACK', '字幕轨不存在')
  let p = m.subtitlePaths?.[track.id]
  if (!p || !exists(p)) {
    p = await fetchPlatformSubtitle(m.url!, track, signal)
    m.subtitlePaths = { ...(m.subtitlePaths || {}), [track.id]: p }
  }
  const segs = parseSubtitle(fs.readFileSync(p, 'utf8'))
  if (!segs.length) throw new MediaError('EMPTY_SUBTITLE', '字幕文件中没有可用文本', '可上传其他字幕后重试')
  const durMs = m.durationSec ? m.durationSec * 1000 : null
  const valid = (durMs ? segs.filter(s => s.start <= durMs + 2000) : segs).map((s, i) => ({ ...s, i }))
  const tr = { id: id('tr'), owner, materialId: m.id, trackId, source: track.source, lang: track.lang, segments: valid, createdAt: now() }
  db.transcripts.push(tr as any)
  save()
  return tr
}

/** 删除过期产物（按 FILE_TTL_HOURS 配置） */
export function cleanupExpired() {
  const t = Date.now()
  for (const f of db.files) {
    if (f.role === 'output' && f.expiresAt && Date.parse(f.expiresAt) < t && exists(f.path)) fs.rmSync(f.path, { force: true })
  }
  for (const n of fs.readdirSync(TMP_DIR)) {
    const p = path.join(TMP_DIR, n)
    try { if (t - fs.statSync(p).mtimeMs > 6 * 3600_000 && n.startsWith('frame_')) fs.rmSync(p, { force: true }) } catch { /* ignore */ }
  }
}

// ---------- 衍生内容：翻译、思维导图、视频转图文 ----------
function transcriptFor(t: STask, m: SMaterial) {
  const want = t.params.transcriptId as string | undefined
  const tr = (want && db.transcripts.find(x => x.id === want && x.materialId === m.id))
    || db.transcripts.find(x => x.id === db.summaries.find(s => s.materialId === m.id)?.transcriptId)
    || db.transcripts.find(x => x.materialId === m.id)
  if (!tr) throw new MediaError('NO_TRANSCRIPT', '还没有字幕原文', '先生成总结、读取字幕或进行语音识别')
  return tr
}
const summaryFor = (m: SMaterial, trId: string) => db.summaries.find(s => s.materialId === m.id && s.transcriptId === trId)

async function doTranslate(t: STask, m: SMaterial, signal: AbortSignal) {
  const tr = transcriptFor(t, m)
  const lang = String(t.params.lang || 'en')
  update(t, { stage: 'translating', progress: 0, message: `翻译 ${tr.segments.length} 条字幕` })
  const r = await translateSegments(tr.segments, lang, { signal, provider: (t.params.provider as string) || null, onProgress: p => update(t, { progress: p }) })
  db.translations = db.translations.filter(x => !(x.transcriptId === tr.id && x.lang === lang))
  const x = { id: id('tl'), owner: t.owner, materialId: m.id, transcriptId: tr.id, lang, texts: r.texts, model: r.model, createdAt: now() }
  db.translations.push(x)
  update(t, { resultId: x.id, message: `已翻译 ${Object.keys(r.texts).length} 条` })
}

async function doMindMap(t: STask, m: SMaterial, signal: AbortSignal) {
  const tr = transcriptFor(t, m)
  const lang = String(t.params.lang || 'zh-CN')
  update(t, { stage: 'mapping', progress: null, message: '梳理主题与层级' })
  const r = await buildMindMap(tr.segments, summaryFor(m, tr.id), lang, { signal, provider: (t.params.provider as string) || null })
  const x = { id: id('mm'), owner: t.owner, materialId: m.id, transcriptId: tr.id, lang, root: { ...r.root, title: r.root.title || m.title }, model: r.model, createdAt: now() }
  db.mindmaps.unshift(x)
  update(t, { resultId: x.id, message: undefined })
}

async function doArticle(t: STask, m: SMaterial, signal: AbortSignal) {
  const tr = transcriptFor(t, m)
  const lang = String(t.params.lang || 'zh-CN')
  const style = (['article', 'blog', 'notes', 'xhs'].includes(String(t.params.style)) ? t.params.style : 'article') as any
  // 截图需要本地源文件；链接素材会先获取
  let withShots = t.params.withShots !== false && m.hasVideo
  if (withShots) { try { await ensureLocal(t, m, signal) } catch { withShots = false } }
  update(t, { stage: 'writing', progress: null, message: withShots ? '撰写正文并挑选配图画面' : '撰写正文' })
  const r = await buildArticle(tr.segments, summaryFor(m, tr.id), m.id, lang, style, withShots, { signal, provider: (t.params.provider as string) || null })
  const x = { id: id('ar'), owner: t.owner, materialId: m.id, transcriptId: tr.id, lang, style, title: r.title, html: r.html, withShots, model: r.model, createdAt: now(), updatedAt: now() }
  db.articles.unshift(x)
  update(t, { resultId: x.id, message: undefined })
}
