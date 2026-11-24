// 多模型接入：Claude 走官方 SDK，其余服务走 OpenAI 兼容接口（/chat/completions）
// 配置保存在 data/llm.json（含密钥，已在 .gitignore 中忽略）；仅本机可修改
import fs from 'node:fs'
import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { DATA, CLAUDE_MODEL } from './config.ts'
import { MediaError } from './media.ts'

export type Kind = 'anthropic' | 'openai'
export interface Preset {
  id: string
  label: string
  kind: Kind
  baseURL: string
  /** 建议模型（可在设置中改成任意模型名） */
  defaultModel: string
  /** 单次请求可放入的原文字符数，超出则分块汇总 */
  maxChars: number
  keyOptional?: boolean
  site: string
}

export const PRESETS: Preset[] = [
  { id: 'anthropic', label: 'Anthropic Claude', kind: 'anthropic', baseURL: 'https://api.anthropic.com', defaultModel: CLAUDE_MODEL, maxChars: 400_000, site: 'console.anthropic.com' },
  { id: 'openai', label: 'OpenAI', kind: 'openai', baseURL: 'https://api.openai.com/v1', defaultModel: '', maxChars: 100_000, site: 'platform.openai.com' },
  { id: 'gemini', label: 'Google Gemini', kind: 'openai', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: '', maxChars: 400_000, site: 'aistudio.google.com' },
  { id: 'deepseek', label: 'DeepSeek', kind: 'openai', baseURL: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat', maxChars: 60_000, site: 'platform.deepseek.com' },
  { id: 'qwen', label: '通义千问（阿里云百炼）', kind: 'openai', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-plus', maxChars: 60_000, site: 'bailian.console.aliyun.com' },
  { id: 'moonshot', label: 'Kimi（月之暗面）', kind: 'openai', baseURL: 'https://api.moonshot.cn/v1', defaultModel: '', maxChars: 60_000, site: 'platform.moonshot.cn' },
  { id: 'zhipu', label: '智谱 GLM', kind: 'openai', baseURL: 'https://open.bigmodel.cn/api/paas/v4', defaultModel: '', maxChars: 60_000, site: 'open.bigmodel.cn' },
  { id: 'doubao', label: '豆包（火山方舟）', kind: 'openai', baseURL: 'https://ark.cn-beijing.volces.com/api/v3', defaultModel: '', maxChars: 60_000, site: 'console.volcengine.com/ark' },
  { id: 'siliconflow', label: '硅基流动 SiliconFlow', kind: 'openai', baseURL: 'https://api.siliconflow.cn/v1', defaultModel: '', maxChars: 60_000, site: 'cloud.siliconflow.cn' },
  { id: 'openrouter', label: 'OpenRouter', kind: 'openai', baseURL: 'https://openrouter.ai/api/v1', defaultModel: '', maxChars: 100_000, site: 'openrouter.ai' },
  { id: 'custom', label: '自定义（OpenAI 兼容 / 本地 Ollama）', kind: 'openai', baseURL: 'http://localhost:11434/v1', defaultModel: '', maxChars: 30_000, keyOptional: true, site: '' },
]
export const presetOf = (id: string) => PRESETS.find(p => p.id === id)

interface ProviderConf { apiKey?: string; model?: string; baseURL?: string }
interface LlmConfig { active: string | null; providers: Record<string, ProviderConf> }

const FILE = path.join(DATA, 'llm.json')
function load(): LlmConfig {
  try { return { active: null, providers: {}, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) } } catch { return { active: null, providers: {} } }
}
let cfg = load()
const persist = () => fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2))

/** 合并预设、文件配置与环境变量（ANTHROPIC_API_KEY 兼容旧配置） */
export function resolved(id: string) {
  const p = presetOf(id)
  if (!p) return null
  const c = cfg.providers[id] || {}
  const apiKey = c.apiKey || (id === 'anthropic' ? process.env.ANTHROPIC_API_KEY || '' : '')
  const model = (c.model || p.defaultModel || '').trim()
  const baseURL = (c.baseURL || p.baseURL).replace(/\/+$/, '')
  const ready = !!model && (!!apiKey || !!p.keyOptional) && (id !== 'anthropic' || !!apiKey || !!process.env.ANTHROPIC_AUTH_TOKEN)
  return { ...p, apiKey, model, baseURL, ready }
}

export function readyProviders() { return PRESETS.map(p => resolved(p.id)!).filter(p => p.ready) }

export function activeProvider(prefer?: string | null) {
  const want = prefer ? resolved(prefer) : null
  if (want?.ready) return want
  const act = cfg.active ? resolved(cfg.active) : null
  if (act?.ready) return act
  return readyProviders()[0] || null
}

const mask = (k: string) => (k ? `${k.slice(0, 3)}…${k.slice(-4)}` : '')

/** 供设置页展示（密钥只显示首尾几位） */
export function publicConfig() {
  const act = activeProvider()
  return {
    active: act?.id || null,
    providers: PRESETS.map(p => {
      const r = resolved(p.id)!
      const c = cfg.providers[p.id] || {}
      return {
        id: p.id, label: p.label, kind: p.kind, site: p.site, keyOptional: !!p.keyOptional,
        defaultBaseURL: p.baseURL, defaultModel: p.defaultModel,
        baseURL: r.baseURL, model: r.model, hasKey: !!r.apiKey, keyMasked: mask(r.apiKey),
        keyFromEnv: !c.apiKey && !!r.apiKey, ready: r.ready,
      }
    }),
  }
}

const KEY_RE = /^[\x21-\x7e]{8,400}$/ // 可见 ASCII，无空格换行

export function updateProvider(id: string, patch: { apiKey?: string; model?: string; baseURL?: string; clearKey?: boolean; makeActive?: boolean }) {
  const p = presetOf(id)
  if (!p) throw new MediaError('BAD_PROVIDER', '未知的模型服务')
  const c = { ...(cfg.providers[id] || {}) }
  if (patch.clearKey) delete c.apiKey
  if (patch.apiKey !== undefined && patch.apiKey !== '') {
    const k = patch.apiKey.trim()
    if (!KEY_RE.test(k)) throw new MediaError('BAD_KEY', '密钥格式不正确', '请粘贴完整密钥，不要包含空格或换行')
    c.apiKey = k
  }
  if (patch.model !== undefined) {
    const m = patch.model.trim()
    if (m && !/^[\w.:/@+-]{1,120}$/.test(m)) throw new MediaError('BAD_MODEL', '模型名称包含不支持的字符')
    c.model = m || undefined
  }
  if (patch.baseURL !== undefined) {
    const u = patch.baseURL.trim()
    if (u) {
      let url: URL
      try { url = new URL(u) } catch { throw new MediaError('BAD_URL', '接口地址格式不正确') }
      if (!/^https?:$/.test(url.protocol)) throw new MediaError('BAD_URL', '接口地址必须以 http:// 或 https:// 开头')
      c.baseURL = u.replace(/\/+$/, '')
    } else delete c.baseURL
  }
  cfg.providers[id] = c
  if (patch.makeActive) cfg.active = id
  persist()
  if (id === 'anthropic') anthropic = null
  return publicConfig()
}

export function setActive(id: string) {
  if (!presetOf(id)) throw new MediaError('BAD_PROVIDER', '未知的模型服务')
  cfg.active = id
  persist()
  return publicConfig()
}

// ---------- 调用 ----------
let anthropic: Anthropic | null = null
let anthropicKey = ''
function anthropicClient(key: string) {
  if (!anthropic || anthropicKey !== key) { anthropic = key ? new Anthropic({ apiKey: key }) : new Anthropic(); anthropicKey = key }
  return anthropic
}

export interface GenResult<T> { data: T; model: string; provider: string }
type R = NonNullable<ReturnType<typeof resolved>>

function parseJsonLoose(text: string) {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  try { return JSON.parse(t) } catch {
    const a = t.indexOf('{'), b = t.lastIndexOf('}')
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1))
    throw new SyntaxError('not json')
  }
}

async function callAnthropic<T>(r: R, system: string, user: string, schema: object, signal?: AbortSignal): Promise<GenResult<T>> {
  try {
    const stream = anthropicClient(r.apiKey).beta.messages.stream({
      model: r.model,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
      system,
      messages: [{ role: 'user', content: user }],
    } as any, { signal })
    const msg: any = await stream.finalMessage()
    if (msg.stop_reason === 'refusal') throw new MediaError('MODEL_REFUSED', '模型拒绝处理该内容', '可换用其他模型')
    if (msg.stop_reason === 'max_tokens') throw new MediaError('MODEL_TRUNCATED', '生成内容过长被截断', '可重试摘要')
    const text = (msg.content as any[]).filter(b => b.type === 'text').map(b => b.text).join('')
    return { data: parseJsonLoose(text) as T, model: msg.model || r.model, provider: r.label }
  } catch (e: any) {
    if (e instanceof MediaError) throw e
    if (signal?.aborted) throw new MediaError('CANCELED', '已取消')
    if (e instanceof Anthropic.RateLimitError) throw new MediaError('MODEL_RATE_LIMITED', `${r.label} 限流`, '稍后点击「仅重试摘要」')
    if (e instanceof Anthropic.AuthenticationError) throw new MediaError('MODEL_AUTH', `${r.label} 密钥无效`, '在设置页更新密钥')
    if (e instanceof Anthropic.NotFoundError) throw new MediaError('MODEL_NOT_FOUND', `找不到模型 ${r.model}`, '在设置页检查模型名称')
    if (e instanceof Anthropic.APIConnectionError) throw new MediaError('MODEL_UNREACHABLE', `无法连接 ${r.label}`, '检查网络后重试摘要')
    if (e instanceof Anthropic.APIError) throw new MediaError('MODEL_ERROR', `${r.label} 出错（${e.status ?? ''}）`, '可仅重试摘要')
    if (e instanceof SyntaxError) throw new MediaError('MODEL_BAD_OUTPUT', '生成结果不是有效 JSON', '可仅重试摘要或换用其他模型')
    throw e
  }
}

async function openaiRequest(r: R, body: any, signal?: AbortSignal) {
  let res: Response
  try {
    res = await fetch(`${r.baseURL}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(r.apiKey ? { authorization: `Bearer ${r.apiKey}` } : {}) },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(600_000)]) : AbortSignal.timeout(600_000),
    })
  } catch (e: any) {
    if (signal?.aborted) throw new MediaError('CANCELED', '已取消')
    throw new MediaError('MODEL_UNREACHABLE', `无法连接 ${r.label}（${r.baseURL}）`, '检查网络或接口地址')
  }
  const text = await res.text()
  let j: any = null
  try { j = JSON.parse(text) } catch { /* 非 JSON 错误页 */ }
  return { res, j, text }
}

async function callOpenAI<T>(r: R, system: string, user: string, schema: object, signal?: AbortSignal): Promise<GenResult<T>> {
  const sys = `${system}\n\n只输出一个 JSON 对象，不要输出任何其他文字或代码块标记。JSON 必须符合以下 JSON Schema：\n${JSON.stringify(schema)}`
  const base = { model: r.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }
  let { res, j, text } = await openaiRequest(r, { ...base, response_format: { type: 'json_object' } }, signal)
  // 部分服务或模型不支持 response_format，去掉后重试一次
  if (res.status === 400 && /response_format|json_object|not support/i.test(text)) ({ res, j, text } = await openaiRequest(r, base, signal))
  const errMsg = String(j?.error?.message || j?.message || text || '').slice(0, 200)
  if (res.status === 401 || res.status === 403) throw new MediaError('MODEL_AUTH', `${r.label} 拒绝访问：${errMsg}`, '在设置页检查密钥')
  if (res.status === 404) throw new MediaError('MODEL_NOT_FOUND', `${r.label} 找不到模型或接口：${errMsg}`, '检查模型名称与接口地址')
  if (res.status === 429) throw new MediaError('MODEL_RATE_LIMITED', `${r.label} 限流或额度不足：${errMsg}`, '稍后点击「仅重试摘要」')
  if (!res.ok) throw new MediaError('MODEL_ERROR', `${r.label} 出错（${res.status}）：${errMsg}`, '可仅重试摘要或换用其他模型')
  const choice = j?.choices?.[0]
  if (choice?.finish_reason === 'length') throw new MediaError('MODEL_TRUNCATED', '生成内容过长被截断', '可重试摘要或换用上下文更长的模型')
  if (choice?.finish_reason === 'content_filter') throw new MediaError('MODEL_REFUSED', '内容被模型服务过滤', '可换用其他模型')
  const content = choice?.message?.content
  const out = typeof content === 'string' ? content : Array.isArray(content) ? content.map((x: any) => x.text || '').join('') : ''
  try { return { data: parseJsonLoose(out) as T, model: j?.model || r.model, provider: r.label } }
  catch { throw new MediaError('MODEL_BAD_OUTPUT', '生成结果不是有效 JSON', '可仅重试摘要或换用其他模型') }
}

export async function generateJson<T>(system: string, user: string, schema: object, opts: { signal?: AbortSignal; provider?: string | null } = {}): Promise<GenResult<T>> {
  const r = activeProvider(opts.provider)
  if (!r) throw new MediaError('SUMMARY_NOT_CONFIGURED', '还没有配置可用的生成模型', '在「设置 → AI 模型」中填写任一服务的密钥与模型后，点击「仅重试摘要」')
  return r.kind === 'anthropic' ? callAnthropic<T>(r, system, user, schema, opts.signal) : callOpenAI<T>(r, system, user, schema, opts.signal)
}

export function maxCharsFor(provider?: string | null) { return activeProvider(provider)?.maxChars ?? 60_000 }

/** 测试连接：发一次极小的请求 */
export async function testProvider(id: string): Promise<{ ok: boolean; message: string }> {
  const r = resolved(id)
  if (!r) return { ok: false, message: '未知的模型服务' }
  if (!r.model) return { ok: false, message: '请先填写模型名称' }
  if (!r.apiKey && !r.keyOptional) return { ok: false, message: '请先填写密钥' }
  try {
    if (r.kind === 'anthropic') {
      const m = await anthropicClient(r.apiKey).models.retrieve(r.model)
      return { ok: true, message: `连接成功：${m.display_name || r.model}` }
    }
    const { res, j, text } = await openaiRequest(r, { model: r.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 5 }, AbortSignal.timeout(30_000))
    if (res.ok) return { ok: true, message: `连接成功：${j?.model || r.model}` }
    return { ok: false, message: `HTTP ${res.status}：${String(j?.error?.message || j?.message || text).slice(0, 180)}` }
  } catch (e: any) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, message: '密钥无效或已被撤销' }
    if (e instanceof Anthropic.NotFoundError) return { ok: false, message: `找不到模型 ${r.model}` }
    if (e instanceof Anthropic.APIConnectionError) return { ok: false, message: '无法连接 Anthropic，请检查网络' }
    return { ok: false, message: String(e?.message || e).slice(0, 180) }
  }
}

/** 获取服务提供的模型列表（支持 /models 的服务） */
export async function listModels(id: string): Promise<string[]> {
  const r = resolved(id)
  if (!r) throw new MediaError('BAD_PROVIDER', '未知的模型服务')
  if (!r.apiKey && !r.keyOptional) throw new MediaError('NO_KEY', '请先保存密钥')
  if (r.kind === 'anthropic') {
    const page = await anthropicClient(r.apiKey).models.list({ limit: 100 })
    return page.data.map(m => m.id)
  }
  const res = await fetch(`${r.baseURL}/models`, { headers: r.apiKey ? { authorization: `Bearer ${r.apiKey}` } : {}, signal: AbortSignal.timeout(20_000) }).catch(() => null)
  if (!res) throw new MediaError('MODEL_UNREACHABLE', `无法连接 ${r.label}`)
  if (!res.ok) throw new MediaError('NO_LIST', `该服务未提供模型列表（HTTP ${res.status}），请手动填写模型名称`)
  const j: any = await res.json().catch(() => ({}))
  const ids = (j.data || j.models || []).map((m: any) => String(m.id || m.name || '').replace(/^models\//, '')).filter(Boolean)
  return [...new Set<string>(ids)].sort()
}
