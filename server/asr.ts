// 语音识别（ASR）：无字幕素材生成带时间轴的原文
// 两种方式：本地 faster-whisper（免费、音频不出本机）或 OpenAI 兼容的 /audio/transcriptions 云服务
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DATA, TMP_DIR } from './config.ts'
import { MediaError, ffmpeg, probe } from './media.ts'
import { resolved as llmResolved } from './llm.ts'
import type { Segment } from '../shared/types.ts'

export interface CloudPreset { id: string; label: string; baseURL: string; model: string; timestamps: boolean; llmKeyFrom?: string; site: string }
export const CLOUD_PRESETS: CloudPreset[] = [
  { id: 'siliconflow', label: '硅基流动 SenseVoice（中文效果好）', baseURL: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/SenseVoiceSmall', timestamps: false, llmKeyFrom: 'siliconflow', site: 'cloud.siliconflow.cn' },
  { id: 'openai', label: 'OpenAI Whisper', baseURL: 'https://api.openai.com/v1', model: 'whisper-1', timestamps: true, llmKeyFrom: 'openai', site: 'platform.openai.com' },
  { id: 'groq', label: 'Groq Whisper', baseURL: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3', timestamps: true, site: 'console.groq.com' },
  { id: 'custom', label: '自定义（OpenAI 兼容）', baseURL: 'http://localhost:8000/v1', model: '', timestamps: true, site: '' },
]
export const LOCAL_MODELS = [
  { id: 'base', label: 'base（约 150 MB，最快）' },
  { id: 'small', label: 'small（约 480 MB，推荐）' },
  { id: 'medium', label: 'medium（约 1.5 GB，更准、更慢）' },
]

interface AsrConfig {
  mode: 'local' | 'cloud' | null
  local: { model: string; mirror: boolean }
  cloud: { provider: string; baseURL?: string; model?: string; apiKey?: string }
}
const FILE = path.join(DATA, 'asr.json')
const MODEL_DIR = path.join(DATA, 'models')
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'asr_local.py')

function load(): AsrConfig {
  const d: AsrConfig = { mode: null, local: { model: 'small', mirror: true }, cloud: { provider: 'siliconflow' } }
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return { ...d, ...j, local: { ...d.local, ...j.local }, cloud: { ...d.cloud, ...j.cloud } } } catch { return d }
}
let cfg = load()
const persist = () => fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2))

// ---------- 本地环境检测 ----------
const PY = process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3')
const PY_ARGS = process.env.PYTHON ? [] : process.platform === 'win32' ? ['-3'] : []
let localCache: { at: number; python: boolean; installed: boolean; version?: string } | null = null

export function localStatus(force = false): Promise<{ python: boolean; installed: boolean; version?: string }> {
  if (!force && localCache && Date.now() - localCache.at < 60_000) return Promise.resolve(localCache)
  return new Promise(resolve => {
    execFile(PY, [...PY_ARGS, '-c', 'import faster_whisper,sys;print(faster_whisper.__version__)'], { timeout: 20_000, windowsHide: true }, (err, stdout, stderr) => {
      const python = !(err && (err as any).code === 'ENOENT')
      const installed = !err && !!stdout.trim()
      localCache = { at: Date.now(), python, installed, version: installed ? stdout.trim() : undefined }
      void stderr
      resolve(localCache)
    })
  })
}
const modelDownloaded = (m: string) => {
  try { return fs.readdirSync(MODEL_DIR).some(n => n.includes(`faster-whisper-${m}`)) } catch { return false }
}

function cloudResolved() {
  const p = CLOUD_PRESETS.find(x => x.id === cfg.cloud.provider) || CLOUD_PRESETS[0]
  const reuse = !cfg.cloud.apiKey && p.llmKeyFrom ? llmResolved(p.llmKeyFrom)?.apiKey || '' : ''
  return {
    ...p,
    baseURL: (cfg.cloud.baseURL || p.baseURL).replace(/\/+$/, ''),
    model: (cfg.cloud.model || p.model).trim(),
    apiKey: cfg.cloud.apiKey || reuse,
    keyFromLlm: !!reuse,
  }
}

export async function asrReady(): Promise<{ ready: boolean; label: string }> {
  if (cfg.mode === 'local') {
    const s = await localStatus()
    return { ready: s.installed, label: s.installed ? `本地 Whisper · ${cfg.local.model}` : '本地 Whisper（未安装）' }
  }
  if (cfg.mode === 'cloud') {
    const c = cloudResolved()
    const ok = !!c.model && (!!c.apiKey || c.id === 'custom')
    return { ready: ok, label: ok ? `${c.label.replace(/（.*）/, '')} · ${c.model}` : `${c.label}（缺少密钥）` }
  }
  return { ready: false, label: '未配置' }
}

const mask = (k: string) => (k ? `${k.slice(0, 3)}…${k.slice(-4)}` : '')
export async function publicAsrConfig() {
  const s = await localStatus()
  const c = cloudResolved()
  const r = await asrReady()
  return {
    mode: cfg.mode, ready: r.ready, label: r.label,
    local: { ...cfg.local, python: s.python, installed: s.installed, version: s.version, models: LOCAL_MODELS.map(m => ({ ...m, downloaded: modelDownloaded(m.id) })) },
    cloud: { provider: c.id, baseURL: c.baseURL, model: c.model, hasKey: !!c.apiKey, keyMasked: mask(c.apiKey), keyFromLlm: c.keyFromLlm },
    presets: CLOUD_PRESETS,
  }
}

const KEY_RE = /^[\x21-\x7e]{8,400}$/
export async function updateAsr(p: { mode?: string | null; localModel?: string; mirror?: boolean; provider?: string; baseURL?: string; model?: string; apiKey?: string; clearKey?: boolean }) {
  if (p.mode !== undefined) {
    if (p.mode !== null && p.mode !== 'local' && p.mode !== 'cloud') throw new MediaError('BAD_MODE', '未知的识别方式')
    cfg.mode = p.mode as any
  }
  if (p.localModel !== undefined) {
    if (!LOCAL_MODELS.some(m => m.id === p.localModel)) throw new MediaError('BAD_MODEL', '未知的本地模型')
    cfg.local.model = p.localModel
  }
  if (p.mirror !== undefined) cfg.local.mirror = !!p.mirror
  if (p.provider !== undefined) {
    if (!CLOUD_PRESETS.some(x => x.id === p.provider)) throw new MediaError('BAD_PROVIDER', '未知的识别服务')
    if (p.provider !== cfg.cloud.provider) cfg.cloud = { provider: p.provider }
  }
  if (p.baseURL !== undefined) {
    const u = p.baseURL.trim()
    if (u) { try { if (!/^https?:$/.test(new URL(u).protocol)) throw 0 } catch { throw new MediaError('BAD_URL', '接口地址格式不正确') } cfg.cloud.baseURL = u }
    else delete cfg.cloud.baseURL
  }
  if (p.model !== undefined) {
    const m = p.model.trim()
    if (m && !/^[\w.:/@+-]{1,120}$/.test(m)) throw new MediaError('BAD_MODEL', '模型名称包含不支持的字符')
    if (m) cfg.cloud.model = m; else delete cfg.cloud.model
  }
  if (p.clearKey) delete cfg.cloud.apiKey
  if (p.apiKey) {
    if (!KEY_RE.test(p.apiKey.trim())) throw new MediaError('BAD_KEY', '密钥格式不正确', '请粘贴完整密钥，不要包含空格或换行')
    cfg.cloud.apiKey = p.apiKey.trim()
  }
  persist()
  return publicAsrConfig()
}

// ---------- 识别 ----------
export interface AsrCtx { signal: AbortSignal; onProgress: (p: number | null, msg?: string) => void }
export interface AsrResult { segments: Segment[]; language: string; engine: string }

/** 抽出 16kHz 单声道音频，体积小、识别服务普遍支持 */
async function extractAudio(src: string, durationSec: number | null, ctx: AsrCtx, start?: number, len?: number, wav = false) {
  const out = path.join(TMP_DIR, `asr_${Date.now()}_${Math.random().toString(36).slice(2)}.${wav ? 'wav' : 'mp3'}`)
  const codec = wav ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'libmp3lame', '-b:a', '48k']
  const args = [...(start !== undefined ? ['-ss', String(start)] : []), '-i', src, ...(len !== undefined ? ['-t', String(len)] : []), '-vn', '-ac', '1', '-ar', '16000', ...codec, out]
  await ffmpeg(args, { durationSec: len ?? durationSec, signal: ctx.signal })
  return out
}

export async function transcribe(src: string, ctx: AsrCtx): Promise<AsrResult> {
  const info = await probe(src)
  if (!info.hasAudio) throw new MediaError('NO_SPEECH', '素材没有音轨，无法进行语音识别')
  const r = await asrReady()
  if (!r.ready) {
    throw new MediaError('ASR_NOT_CONFIGURED', '该素材没有可用字幕，且尚未配置语音识别', '在「设置 → 语音识别」中开启本地 Whisper 或填写云服务密钥后点「重试」；也可以上传 SRT / VTT 字幕')
  }
  return cfg.mode === 'local' ? transcribeLocal(src, info.durationSec, ctx) : transcribeCloud(src, info.durationSec, ctx)
}

function finalize(raw: { start: number; end: number; text: string }[]): Segment[] {
  let last = 0
  return raw
    .filter(s => s.text.trim())
    .sort((a, b) => a.start - b.start)
    .map((s, i) => {
      const start = Math.max(Math.round(s.start * 1000), last)
      const end = Math.max(Math.round(s.end * 1000), start)
      last = start
      return { i, start, end, text: s.text.trim() }
    })
}

async function transcribeLocal(src: string, durationSec: number | null, ctx: AsrCtx): Promise<AsrResult> {
  ctx.onProgress(null, '提取音轨')
  const audio = await extractAudio(src, durationSec, ctx, undefined, undefined, true)
  fs.mkdirSync(MODEL_DIR, { recursive: true })
  const model = cfg.local.model
  const firstRun = !modelDownloaded(model)
  ctx.onProgress(null, firstRun ? `首次使用，正在下载 Whisper ${model} 模型…` : `加载 Whisper ${model} 模型`)
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', HF_HUB_DISABLE_TELEMETRY: '1', ...(cfg.local.mirror ? { HF_ENDPOINT: 'https://hf-mirror.com' } : {}) }
  const segs: { start: number; end: number; text: string }[] = []
  let language = 'und', total = durationSec || 0, error = ''
  await new Promise<void>((resolve, reject) => {
    const p = spawn(PY, [...PY_ARGS, SCRIPT, audio, model, MODEL_DIR], { env, windowsHide: true })
    let buf = '', stderr = ''
    p.stdout.setEncoding('utf8')
    p.stdout.on('data', d => {
      buf += d
      const lines = buf.split(/\r?\n/); buf = lines.pop() || ''
      for (const line of lines) {
        let j: any
        try { j = JSON.parse(line) } catch { continue }
        if (j.type === 'info') { language = j.language; total = j.duration || total; ctx.onProgress(0, `识别语言：${j.language}`) }
        else if (j.type === 'segment') { segs.push(j); if (total) ctx.onProgress(Math.min(0.999, j.end / total), `已转写 ${segs.length} 段`) }
        else if (j.type === 'error') error = j.code === 'NOT_INSTALLED' ? 'NOT_INSTALLED' : j.message
      }
    })
    p.stderr.on('data', d => { stderr += d; if (stderr.length > 20000) stderr = stderr.slice(-10000) })
    const onAbort = () => p.kill('SIGKILL')
    ctx.signal.addEventListener('abort', onAbort)
    p.on('error', e => reject(new MediaError('ASR_LOCAL_FAILED', '无法启动 Python：' + e.message, '检查 Python 是否已安装')))
    p.on('close', code => {
      ctx.signal.removeEventListener('abort', onAbort)
      fs.rm(audio, { force: true }, () => {})
      if (ctx.signal.aborted) return reject(new MediaError('CANCELED', '已取消'))
      if (error === 'NOT_INSTALLED') return reject(new MediaError('ASR_NOT_INSTALLED', '本地语音识别组件未安装', '在设置页按提示安装 faster-whisper，或改用云服务'))
      if (code !== 0 || error) {
        const hint = /Connection|resolve|timed out|HTTPS|SSL|huggingface|hf-mirror/i.test(error + stderr) ? '模型下载失败，请检查网络，或在设置中切换「国内镜像」后重试' : '可重试'
        return reject(new MediaError('ASR_LOCAL_FAILED', '本地语音识别失败：' + (error || stderr.trim().split('\n').pop() || `退出码 ${code}`).slice(0, 200), hint))
      }
      resolve()
    })
  })
  if (!segs.length) throw new MediaError('NO_SPEECH', '没有识别到语音内容', '素材可能只有背景音乐或环境声')
  return { segments: finalize(segs), language, engine: `本地 Whisper ${model}` }
}

async function cloudRequest(c: ReturnType<typeof cloudResolved>, file: string, verbose: boolean, signal: AbortSignal) {
  const fd = new FormData()
  fd.append('file', await fs.openAsBlob(file, { type: 'audio/mpeg' }), path.basename(file))
  fd.append('model', c.model)
  if (verbose) { fd.append('response_format', 'verbose_json'); fd.append('timestamp_granularities[]', 'segment') }
  let res: Response
  try {
    res = await fetch(`${c.baseURL}/audio/transcriptions`, { method: 'POST', body: fd, headers: c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {}, signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]) })
  } catch {
    if (signal.aborted) throw new MediaError('CANCELED', '已取消')
    throw new MediaError('ASR_UNREACHABLE', `无法连接语音识别服务（${c.baseURL}）`, '检查网络或接口地址')
  }
  const text = await res.text()
  let j: any = null
  try { j = JSON.parse(text) } catch { /* 纯文本返回 */ }
  if (!res.ok) {
    const msg = String(j?.error?.message || j?.message || text).slice(0, 200)
    if (res.status === 401 || res.status === 403) throw new MediaError('ASR_AUTH', `语音识别服务拒绝访问：${msg}`, '在设置页检查密钥')
    if (res.status === 429) throw new MediaError('ASR_RATE_LIMITED', `语音识别服务限流或额度不足：${msg}`, '稍后重试')
    if (res.status === 400 && verbose) return null // 不支持 verbose_json，改用纯文本模式
    throw new MediaError('ASR_ERROR', `语音识别出错（${res.status}）：${msg}`, '可重试')
  }
  return j ?? { text }
}

/** 纯文本结果按标点切句，在片段时长内按字数分配时间 */
function spread(text: string, start: number, end: number) {
  const parts = text.replace(/<\|[^|]*\|>/g, '').split(/(?<=[。！？!?；;…\n]|[.,，](?=\s))/).map(s => s.trim()).filter(Boolean)
  const total = parts.reduce((n, s) => n + s.length, 0) || 1
  let t = start
  return parts.map(s => { const d = (end - start) * s.length / total; const seg = { start: t, end: t + d, text: s }; t += d; return seg })
}

async function transcribeCloud(src: string, durationSec: number | null, ctx: AsrCtx): Promise<AsrResult> {
  const c = cloudResolved()
  const dur = durationSec || (await probe(src)).durationSec || 0
  if (!dur) throw new MediaError('NO_DURATION', '无法读取素材时长')
  // 支持时间戳的服务按 10 分钟分片；只返回文本的服务按 30 秒分片以保留大致时间轴
  let chunk = c.timestamps ? 600 : 30
  let verbose = c.timestamps
  const segs: { start: number; end: number; text: string }[] = []
  let language = 'und'
  for (let start = 0; start < dur; start += chunk) {
    const len = Math.min(chunk, dur - start)
    ctx.onProgress(start / dur, `转写 ${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, '0')} 起的片段`)
    const piece = await extractAudio(src, null, ctx, start, len)
    try {
      let j = await cloudRequest(c, piece, verbose, ctx.signal)
      if (j === null) { verbose = false; j = await cloudRequest(c, piece, false, ctx.signal) }
      if (verbose && Array.isArray(j.segments)) {
        language = j.language || language
        for (const s of j.segments) segs.push({ start: start + Number(s.start), end: start + Number(s.end), text: String(s.text || '') })
      } else {
        // 服务只返回文本：若分片过长，改为 30 秒分片重新开始以保证时间精度
        if (chunk > 30 && dur > 30) { chunk = 30; verbose = false; segs.length = 0; start = -chunk; continue }
        segs.push(...spread(String(j.text || ''), start, start + len))
      }
    } finally { fs.rm(piece, { force: true }, () => {}) }
  }
  if (!segs.some(s => s.text.trim())) throw new MediaError('NO_SPEECH', '没有识别到语音内容', '素材可能只有背景音乐或环境声')
  return { segments: finalize(segs), language, engine: `${c.label.replace(/（.*）/, '')} · ${c.model}` }
}

/** 测试云服务：转写 2 秒静音 */
export async function testCloud(): Promise<{ ok: boolean; message: string }> {
  const c = cloudResolved()
  if (!c.model) return { ok: false, message: '请先填写模型名称' }
  if (!c.apiKey && c.id !== 'custom') return { ok: false, message: '请先填写密钥' }
  const f = path.join(TMP_DIR, `asr_test_${Date.now()}.mp3`)
  try {
    await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '2', '-c:a', 'libmp3lame', '-b:a', '32k', f])
    const j = await cloudRequest(c, f, false, AbortSignal.timeout(60_000))
    return { ok: true, message: `连接成功${j && typeof j.text === 'string' ? '' : ''}` }
  } catch (e: any) {
    return { ok: false, message: e?.message || String(e) }
  } finally { fs.rm(f, { force: true }, () => {}) }
}
