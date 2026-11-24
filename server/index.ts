import express from 'express'
import multer from 'multer'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { db, save, saveNow, id, now, strip, type SMaterial } from './db.ts'
import { FFMPEG, FFPROBE, ytdlp, DOUYIN_PARSER_URL, PORT, MAX_UPLOAD_MB, MAX_DURATION_MIN, FILE_TTL_HOURS, UPLOAD_DIR, TMP_DIR, ROOT, exists } from './config.ts'
import { MediaError, probe, grabFrame, VIDEO_IN, AUDIO_IN, MP3_PRESETS, M4A_PRESETS } from './media.ts'
import { resolveLink, normalizeUrl, capsFor, extractUrl, detectPlatform } from './sources.ts'
import { submit, cancel, retry, recoverOnBoot, registerFile, transcriptFromUpload, transcriptForTrack, delogoFilter, cleanupExpired } from './tasks.ts'
import { ask } from './summary.ts'
import { asrReady, publicAsrConfig, updateAsr, testCloud, localStatus } from './asr.ts'
import { getMarkdownDirectory, setMarkdownDirectory, writeMarkdown } from './markdown-export.ts'
import { publicConfig, updateProvider, setActive, testProvider, listModels, activeProvider, readyProviders } from './llm.ts'
import type { Health, TaskType } from '../shared/types.ts'

const app = express()
app.use(express.json({ limit: '1mb' }))

// 访客身份：按 cookie 隔离素材与结果（登录系统接入后替换为用户 ID）
app.use((req, res, next) => {
  const m = /(?:^|;\s*)mf_uid=([a-f0-9]{32})/.exec(req.headers.cookie || '')
  let uid = m?.[1]
  if (!uid) {
    uid = crypto.randomBytes(16).toString('hex')
    res.setHeader('Set-Cookie', `mf_uid=${uid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`)
  }
  ;(req as any).uid = uid
  next()
})
const uid = (req: express.Request) => (req as any).uid as string

const fail = (res: express.Response, status: number, code: string, message: string, recover?: string) => res.status(status).json({ error: { code, message, recover } })
const handle = (fn: (req: express.Request, res: express.Response) => Promise<any> | any) => async (req: express.Request, res: express.Response) => {
  try { await fn(req, res) } catch (e: any) {
    if (e instanceof MediaError) return fail(res, 422, e.code, e.message, e.recover)
    console.error(e)
    fail(res, 500, 'INTERNAL', '服务器内部错误：' + String(e?.message || e).slice(0, 200))
  }
}

const own = <T extends { owner: string }>(arr: T[], idv: string, owner: string) => arr.find((x: any) => x.id === idv && x.owner === owner)

function detail(m: SMaterial) {
  return {
    material: strip(m),
    tasks: db.tasks.filter(t => t.materialId === m.id).map(strip),
    files: db.files.filter(f => f.materialId === m.id).map(f => ({ ...strip(f), expired: !exists(f.path) })),
    transcripts: db.transcripts.filter(t => t.materialId === m.id).map(strip),
    summaries: db.summaries.filter(s => s.materialId === m.id).map(strip),
    qa: db.qa.filter(q => q.materialId === m.id).map(strip),
    translations: db.translations.filter(x => x.materialId === m.id).map(strip),
    mindmaps: db.mindmaps.filter(x => x.materialId === m.id).map(strip),
    articles: db.articles.filter(x => x.materialId === m.id).map(strip),
  }
}

// ---------- 能力 ----------
app.get('/api/health', handle(async (_req, res) => {
  const asr = await asrReady()
  const h: Health = {
    ffmpeg: !!FFMPEG && exists(FFMPEG), ffprobe: !!FFPROBE && exists(FFPROBE), ytdlp: !!ytdlp(),
    llmReady: !!activeProvider(), llmLabel: (() => { const a = activeProvider(); return a ? `${a.label} · ${a.model}` : '' })(),
    llmProviders: readyProviders().map(p => ({ id: p.id, label: p.label, model: p.model })),
    douyinProvider: !!DOUYIN_PARSER_URL, asr: asr.ready, asrLabel: asr.label, maxUploadMB: MAX_UPLOAD_MB, maxDurationMin: MAX_DURATION_MIN, fileTtlHours: FILE_TTL_HOURS,
  }
  res.json({ ...h, presets: { mp3: MP3_PRESETS, m4a: M4A_PRESETS }, accept: { video: VIDEO_IN.slice(0, 3), audio: AUDIO_IN.slice(0, 4) } })
}))

// ---------- 设置：写入 API 密钥（仅限本机访问） ----------
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
function localOnly(req: express.Request) {
  if (!LOOPBACK.has(req.socket.remoteAddress || '')) return false
  const host = String(req.headers.host || '').replace(/:\d+$/, '')
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return false
  const origin = req.headers.origin
  if (origin) { try { if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) return false } catch { return false } }
  return true
}

// 多模型配置：密钥保存在 data/llm.json，仅本机可读写
const guard = (fn: (req: express.Request, res: express.Response) => any) => handle(async (req, res) => {
  if (!localOnly(req)) return fail(res, 403, 'LOCAL_ONLY', '只能在运行服务的这台电脑上修改模型设置')
  await fn(req, res)
})

const localExport = (fn: (req: express.Request, res: express.Response) => Promise<void>) => handle(async (req, res) => {
  const origin = req.get('origin')
  if (!localOnly(req) || (origin && origin !== `${req.protocol}://${req.get('host')}`)) {
    return fail(res, 403, 'LOCAL_ONLY', '请在运行 MediaFlow 的这台电脑上设置或保存导出文件。')
  }
  if (req.method !== 'GET' && !req.is('application/json')) {
    return fail(res, 415, 'BAD_CONTENT_TYPE', '需要 JSON 请求。')
  }
  await fn(req, res)
})

app.get('/api/settings/markdown-export', localExport(async (_req, res) => {
  res.json({ directory: await getMarkdownDirectory() })
}))
app.put('/api/settings/markdown-export', localExport(async (req, res) => {
  if (typeof req.body?.directory !== 'string') {
    fail(res, 400, 'EXPORT_PATH', '请输入文件夹路径。')
    return
  }
  res.json({ directory: await setMarkdownDirectory(req.body.directory) })
}))
app.post('/api/exports/markdown', localExport(async (req, res) => {
  const { title, markdown } = req.body || {}
  if (typeof title !== 'string' || typeof markdown !== 'string' || !markdown.trim()) {
    fail(res, 400, 'EXPORT_CONTENT', '没有可导出的 Markdown 内容。')
    return
  }
  res.json(await writeMarkdown(title, markdown))
}))
app.get('/api/settings/llm', guard((_req, res) => res.json(publicConfig())))
app.put('/api/settings/llm/:id', guard((req, res) => {
  const b = req.body || {}
  const str = (v: any) => (v === undefined || v === null ? undefined : String(v))
  res.json(updateProvider(req.params.id as string, { apiKey: str(b.apiKey), model: str(b.model), baseURL: str(b.baseURL), clearKey: !!b.clearKey, makeActive: !!b.makeActive }))
}))
app.post('/api/settings/llm/active', guard((req, res) => res.json(setActive(String(req.body?.id || '')))))
app.post('/api/settings/llm/:id/test', guard(async (req, res) => res.json(await testProvider(req.params.id as string))))
app.get('/api/settings/asr', guard(async (_req, res) => res.json(await publicAsrConfig())))
app.put('/api/settings/asr', guard(async (req, res) => {
  const b = req.body || {}
  const str = (v: any) => (v === undefined || v === null ? undefined : String(v))
  res.json(await updateAsr({ mode: b.mode === undefined ? undefined : b.mode, localModel: str(b.localModel), mirror: b.mirror === undefined ? undefined : !!b.mirror, provider: str(b.provider), baseURL: str(b.baseURL), model: str(b.model), apiKey: str(b.apiKey), clearKey: !!b.clearKey }))
}))
app.post('/api/settings/asr/test', guard(async (_req, res) => res.json(await testCloud())))
app.post('/api/settings/asr/recheck', guard(async (_req, res) => { await localStatus(true); res.json(await publicAsrConfig()) }))
app.get('/api/settings/llm/:id/models', guard(async (req, res) => res.json({ models: await listModels(req.params.id as string) })))

// ---------- 素材 ----------
app.get('/api/materials', (req, res) => {
  const list = db.materials.filter(m => m.owner === uid(req)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  res.json(list.map(m => ({ ...strip(m), taskCount: db.tasks.filter(t => t.materialId === m.id).length })))
})

app.post('/api/materials/resolve', handle(async (req, res) => {
  const input = String(req.body?.input || '').trim()
  if (!input) return fail(res, 400, 'EMPTY', '请输入链接或分享文案')
  const url = extractUrl(input)
  if (!url) return fail(res, 422, 'NO_URL', '没有在输入中识别到链接', '请粘贴视频/音乐链接或整段分享文案，或上传本地文件')
  const r = await resolveLink(input)
  if (r.durationSec && r.durationSec > MAX_DURATION_MIN * 60) throw new MediaError('TOO_LONG', `素材时长超过 ${MAX_DURATION_MIN} 分钟上限`)
  // 同一用户、同一规范化来源只保留一个素材条目（FR-16、AC-15）
  const key = normalizeUrl(r.url, r.platform, r.sourceId)
  const existing = db.materials.find(m => m.owner === uid(req) && normalizeUrl(m.url || '', m.platform, m.sourceId) === key)
  if (existing) {
    Object.assign(existing, { ...r, subtitles: r.subtitles.length ? [...existing.subtitles.filter(s => s.source === 'upload'), ...r.subtitles] : existing.subtitles, input, updatedAt: now() })
    save()
    return res.json({ ...detail(existing), reused: true })
  }
  const m: SMaterial = { id: id('mat'), owner: uid(req), sourceType: 'link', input, localFileId: null, createdAt: now(), updatedAt: now(), ...r }
  db.materials.unshift(m)
  save()
  res.json({ ...detail(m), reused: false })
}))

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, id('up') + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 },
})

app.post('/api/materials/upload', (req, res, next) => {
  upload.single('file')(req, res, (err: any) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return fail(res, 413, 'TOO_LARGE', `文件超过 ${MAX_UPLOAD_MB} MB 上限`)
    if (err) return fail(res, 400, 'UPLOAD_FAILED', '上传失败：' + err.message)
    next()
  })
}, handle(async (req, res) => {
  const file = req.file
  if (!file) return fail(res, 400, 'NO_FILE', '没有收到文件')
  const original = Buffer.from(file.originalname, 'latin1').toString('utf8')
  const ext = path.extname(original).slice(1).toLowerCase()
  if (![...VIDEO_IN, ...AUDIO_IN].includes(ext)) {
    fs.rmSync(file.path, { force: true })
    return fail(res, 415, 'UNSUPPORTED', `不支持 .${ext || '?'} 文件`, '支持 MP4、MOV、WebM、MP3、WAV、M4A、FLAC')
  }
  let info
  try { info = await probe(file.path) } catch (e) { fs.rmSync(file.path, { force: true }); throw e }
  // 服务端核验实际媒体类型、可解码性及时长（FR-02）
  if (!info.hasAudio && !info.hasVideo) { fs.rmSync(file.path, { force: true }); return fail(res, 422, 'NO_STREAMS', '文件中没有可解码的音视频流') }
  if (info.durationSec && info.durationSec > MAX_DURATION_MIN * 60) { fs.rmSync(file.path, { force: true }); return fail(res, 422, 'TOO_LONG', `时长超过 ${MAX_DURATION_MIN} 分钟上限`) }
  const kind = info.hasVideo ? 'video' : 'audio'
  const title = info.tags.title || original.replace(/\.[^.]+$/, '')
  const m: SMaterial = {
    id: id('mat'), owner: uid(req), sourceType: 'upload', platform: 'upload', input: original, title, artist: info.tags.artist,
    durationSec: info.durationSec, mediaKind: kind, hasVideo: info.hasVideo, hasAudio: info.hasAudio, width: info.width, height: info.height,
    container: info.container, videoCodec: info.videoCodec, audioCodec: info.audioCodec, bitrateKbps: info.bitrateKbps, sizeBytes: file.size,
    localFileId: null, subtitles: [], formats: [{ id: 'original', label: '原文件', ext, height: info.height, sizeBytes: file.size, audioOnly: kind === 'audio' }],
    capabilities: capsFor(kind, info.hasAudio, info.hasVideo, { ok: true }), musicAvailability: kind === 'audio' ? 'full' : undefined,
    createdAt: now(), updatedAt: now(),
  }
  const f = await registerFile(uid(req), m, file.path, { role: 'original', name: title, info })
  m.localFileId = f.id
  db.materials.unshift(m)
  save()
  res.json(detail(m))
}))

app.get('/api/materials/:id', (req, res) => {
  const m = own(db.materials, req.params.id, uid(req))
  if (!m) return fail(res, 404, 'NOT_FOUND', '素材不存在或无权访问')
  res.json(detail(m))
})

app.patch('/api/materials/:id', (req, res) => {
  const m = own(db.materials, req.params.id, uid(req))
  if (!m) return fail(res, 404, 'NOT_FOUND', '素材不存在或无权访问')
  const title = String(req.body?.title ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 120)
  if (!title) return fail(res, 400, 'EMPTY', '标题不能为空')
  m.title = title; m.updatedAt = now(); save()
  res.json(strip(m))
})

app.put('/api/articles/:id', (req, res) => {
  const a = own(db.articles, req.params.id, uid(req))
  if (!a) return fail(res, 404, 'NOT_FOUND', '图文不存在')
  if (req.body?.title !== undefined) a.title = String(req.body.title).slice(0, 200)
  if (req.body?.html !== undefined) {
    const html = String(req.body.html)
    if (html.length > 800_000) return fail(res, 413, 'TOO_LARGE', '内容过长')
    a.html = html
  }
  a.updatedAt = now(); save()
  res.json({ ok: true, updatedAt: a.updatedAt })
})

app.delete('/api/materials/:id', (req, res) => {
  const m = own(db.materials, req.params.id, uid(req))
  if (!m) return fail(res, 404, 'NOT_FOUND', '素材不存在或无权访问')
  for (const t of db.tasks.filter(t => t.materialId === m.id)) cancel(t)
  for (const f of db.files.filter(f => f.materialId === m.id)) fs.rmSync(f.path, { force: true })
  for (const p of Object.values(m.subtitlePaths || {})) fs.rmSync(p, { force: true })
  db.tasks = db.tasks.filter(t => t.materialId !== m.id)
  db.files = db.files.filter(f => f.materialId !== m.id)
  db.transcripts = db.transcripts.filter(t => t.materialId !== m.id)
  db.summaries = db.summaries.filter(s => s.materialId !== m.id)
  db.qa = db.qa.filter(q => q.materialId !== m.id)
  db.translations = db.translations.filter(x => x.materialId !== m.id)
  db.mindmaps = db.mindmaps.filter(x => x.materialId !== m.id)
  db.articles = db.articles.filter(x => x.materialId !== m.id)
  db.materials = db.materials.filter(x => x.id !== m.id)
  saveNow()
  res.json({ ok: true })
})

const subUpload = multer({ dest: TMP_DIR, limits: { fileSize: 20 * 1024 * 1024 } })
app.post('/api/materials/:id/subtitles', subUpload.single('file'), handle(async (req, res) => {
  const m = own(db.materials, req.params.id, uid(req))
  const file = req.file
  if (!file) return fail(res, 404, 'NOT_FOUND', '素材不存在')
  let pending = file.path
  let tr
  try {
    if (!m) return fail(res, 404, 'NOT_FOUND', '素材不存在')
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8')
    if (!/\.(srt|vtt)$/i.test(name)) return fail(res, 415, 'UNSUPPORTED', '只支持 SRT / VTT 字幕')
    const dest = path.join(UPLOAD_DIR, id('sub') + path.extname(name).toLowerCase())
    fs.renameSync(pending, dest)
    pending = dest
    tr = transcriptFromUpload(uid(req), m, dest, name)
    pending = ''
  } finally {
    if (pending) fs.rmSync(pending, { force: true })
  }
  res.json({ ok: true, segments: tr.segments.length, detail: detail(m) })
}))

app.post('/api/materials/:id/transcripts', handle(async (req, res) => {
  const m = own(db.materials, req.params.id, uid(req))
  if (!m) return fail(res, 404, 'NOT_FOUND', '素材不存在')
  const tr = await transcriptForTrack(uid(req), m, String(req.body?.trackId || ''))
  res.json(strip(tr))
}))

app.get('/api/materials/:id/frame', handle(async (req, res) => {
  const m = own(db.materials, req.params.id, uid(req))
  const f = m?.localFileId ? db.files.find(x => x.id === m.localFileId) : null
  if (!m || !f || !exists(f.path)) return fail(res, 404, 'NO_SOURCE', '需要先获取源文件')
  const t = Number(req.query.t || 0)
  const r = ['x', 'y', 'w', 'h'].map(k => Number(req.query[k]))
  const out = path.join(TMP_DIR, `frame_${crypto.randomBytes(6).toString('hex')}.jpg`)
  let vf: string | undefined
  if (r.every(v => Number.isFinite(v))) { const info = await probe(f.path); vf = delogoFilter(info, { x: r[0], y: r[1], w: r[2], h: r[3] }) }
  await grabFrame(f.path, t, out, vf)
  res.setHeader('Cache-Control', 'private, max-age=600')
  res.sendFile(out, () => fs.rm(out, { force: true }, () => {}))
}))

app.post('/api/materials/:id/ask', handle(async (req, res) => {
  const m = own(db.materials, req.params.id, uid(req))
  if (!m) return fail(res, 404, 'NOT_FOUND', '素材不存在')
  const tr = db.transcripts.find(t => t.materialId === m.id && t.id === req.body?.transcriptId) || db.transcripts.find(t => t.materialId === m.id)
  if (!tr) return fail(res, 422, 'NO_TRANSCRIPT', '还没有可用的字幕原文', '先生成总结或上传字幕')
  const q = String(req.body?.question || '').trim().slice(0, 500)
  if (!q) return fail(res, 400, 'EMPTY', '请输入问题')
  const r = await ask(tr.segments, q, undefined, req.body?.provider ? String(req.body.provider) : null)
  const item = { id: id('qa'), owner: uid(req), materialId: m.id, transcriptId: tr.id, question: q, ...r, createdAt: now() }
  db.qa.push(item)
  save()
  res.json(strip(item))
}))

// ---------- 任务 ----------
const TYPES: TaskType[] = ['download', 'convert', 'extract_audio', 'summarize', 'watermark', 'transcribe', 'translate', 'mindmap', 'article']
app.post('/api/tasks', handle(async (req, res) => {
  const { materialId, type, params } = req.body || {}
  const m = own(db.materials, materialId, uid(req))
  if (!m) return fail(res, 404, 'NOT_FOUND', '素材不存在或无权访问')
  if (!TYPES.includes(type)) return fail(res, 400, 'BAD_TYPE', '未知操作')
  const capKey = ({ download: 'download', convert: 'convert', extract_audio: 'extract', summarize: 'summarize', watermark: 'watermark', transcribe: 'summarize', translate: 'summarize', mindmap: 'summarize', article: 'summarize' } as const)[type as TaskType]
  const cap = m.capabilities[capKey]
  if (!cap.ok) return fail(res, 422, 'NOT_AVAILABLE', cap.reason || '该操作不可用')
  const { task, reused } = submit(uid(req), m, type, params || {})
  res.json({ task: strip(task), reused })
}))

app.get('/api/tasks', (req, res) => {
  const mid = req.query.materialId as string | undefined
  const list = db.tasks.filter(t => t.owner === uid(req) && (!mid || t.materialId === mid))
  res.json(list.map(t => {
    const m = db.materials.find(x => x.id === t.materialId)
    const local = m?.localFileId ? db.files.find(f => f.id === m.localFileId) : null
    return { ...strip(t), material: m ? { id: m.id, title: m.title, platform: m.platform, mediaKind: m.mediaKind, thumbnail: m.thumbnail, durationSec: m.durationSec, container: m.formats[0]?.ext || null, hasFrame: !!(local && exists(local.path) && m.hasVideo) } : null }
  }))
})

app.post('/api/tasks/:id/cancel', (req, res) => {
  const t = own(db.tasks, req.params.id, uid(req))
  if (!t) return fail(res, 404, 'NOT_FOUND', '任务不存在')
  cancel(t)
  res.json(strip(t))
})

app.post('/api/tasks/:id/retry', (req, res) => {
  const t = own(db.tasks, req.params.id, uid(req))
  if (!t) return fail(res, 404, 'NOT_FOUND', '任务不存在')
  res.json(strip(retry(t)))
})

app.delete('/api/tasks/:id', (req, res) => {
  const t = own(db.tasks, req.params.id, uid(req))
  if (!t) return fail(res, 404, 'NOT_FOUND', '任务不存在')
  cancel(t)
  for (const fid of t.outputFileIds) {
    const f = db.files.find(x => x.id === fid)
    if (f && f.role === 'output') { fs.rmSync(f.path, { force: true }); db.files = db.files.filter(x => x.id !== fid) }
  }
  if (t.summaryId) db.summaries = db.summaries.filter(s => s.id !== t.summaryId)
  if (t.resultId) {
    db.translations = db.translations.filter(x => x.id !== t.resultId)
    db.mindmaps = db.mindmaps.filter(x => x.id !== t.resultId)
    db.articles = db.articles.filter(x => x.id !== t.resultId)
  }
  db.tasks = db.tasks.filter(x => x.id !== t.id)
  saveNow()
  res.json({ ok: true })
})

// ---------- 文件：校验归属，支持 Range（播放器拖动） ----------
app.get('/api/files/:id', (req, res) => {
  const f = own(db.files, req.params.id, uid(req))
  if (!f) return fail(res, 404, 'NOT_FOUND', '文件不存在或无权访问')
  if (!exists(f.path)) return fail(res, 410, 'EXPIRED', '下载链接已过期', '在任务中心点击「重新获取」')
  const inline = req.query.inline === '1'
  res.setHeader('Content-Type', f.mime)
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`)
  res.sendFile(f.path, { headers: { 'Content-Type': f.mime }, dotfiles: 'allow' })
})

// 生产模式下直接托管前端构建产物
const dist = path.join(ROOT, 'dist')
if (fs.existsSync(dist)) {
  app.use(express.static(dist))
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')))
}

recoverOnBoot()
setInterval(cleanupExpired, 30 * 60_000).unref()
process.on('SIGINT', () => { saveNow(); process.exit(0) })

app.listen(PORT, '127.0.0.1', () => {
  console.log(`MediaFlow API  http://localhost:${PORT}`)
  console.log(`  ffmpeg: ${FFMPEG ? 'ok' : '缺失'} · yt-dlp: ${ytdlp() || '未安装'} · 生成模型: ${activeProvider() ? activeProvider()!.label + ' · ' + activeProvider()!.model : '未配置'} · 抖音解析: ${DOUYIN_PARSER_URL ? '已配置' : '未配置'}`)
  void detectPlatform
})
