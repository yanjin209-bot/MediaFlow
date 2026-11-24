import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { api, ApiError } from '../lib/api'
import { useToast } from '../ui/bits'

interface ProviderView {
  id: string; label: string; kind: 'anthropic' | 'openai'; site: string; keyOptional: boolean
  defaultBaseURL: string; defaultModel: string; baseURL: string; model: string
  hasKey: boolean; keyMasked: string; keyFromEnv: boolean; ready: boolean
}
interface LlmConfig { active: string | null; providers: ProviderView[] }

/** 多模型接入：每个服务独立保存密钥、模型与接口地址，密钥只在本机服务端保存 */
export function LlmSettings() {
  const toast = useToast()
  const [cfg, setCfg] = useState<LlmConfig | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const load = () => api<LlmConfig>('/api/settings/llm').then(c => { setCfg(c); setErr(null) }).catch((e: ApiError) => setErr(e.message))
  useEffect(() => { load() }, [])

  if (err) return <div className="px-5 py-4 text-sm text-red-300">{err}</div>
  if (!cfg) return <div className="px-5 py-4 text-sm text-ink-3">读取中…</div>
  const activeP = cfg.providers.find(p => p.id === cfg.active)

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <div className="text-sm font-medium">默认模型</div>
          <div className="mt-0.5 text-xs text-ink-3">{activeP ? `${activeP.label} · ${activeP.model}` : '尚未配置可用的模型服务，AI 总结与问答暂不可用'}</div>
        </div>
        <select className="field !w-auto" value={cfg.active || ''} disabled={!cfg.providers.some(p => p.ready)}
          onChange={async e => { try { setCfg(await api('/api/settings/llm/active', { method: 'POST', json: { id: e.target.value } })); toast('已切换默认模型', 'ok') } catch (x: any) { toast(x.message, 'bad') } }}>
          {!cfg.active && <option value="">请先配置一个服务</option>}
          {cfg.providers.filter(p => p.ready).map(p => <option key={p.id} value={p.id}>{p.label} · {p.model}</option>)}
        </select>
      </div>
      <div className="divide-y divide-ink/5 border-t border-ink/5">
        {cfg.providers.map(p => (
          <ProviderRow key={p.id} p={p} active={cfg.active === p.id} open={open === p.id} onToggle={() => setOpen(o => (o === p.id ? null : p.id))} onSaved={c => setCfg(c)} />
        ))}
      </div>
      <div className="px-5 py-3 text-[11px] leading-relaxed text-ink-3">
        密钥只保存在本机服务端的 data/llm.json，页面只显示首尾几位；只有运行服务的这台电脑可以修改。Claude 通过官方 SDK 调用，其余服务使用 OpenAI 兼容接口（/chat/completions），可接入任意兼容服务或本地 Ollama。
      </div>
    </div>
  )
}

function ProviderRow({ p, active, open, onToggle, onSaved }: { p: ProviderView; active: boolean; open: boolean; onToggle: () => void; onSaved: (c: LlmConfig) => void }) {
  const toast = useToast()
  const [key, setKey] = useState('')
  const [model, setModel] = useState(p.model)
  const [baseURL, setBaseURL] = useState(p.baseURL)
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [models, setModels] = useState<string[]>([])
  useEffect(() => { setModel(p.model); setBaseURL(p.baseURL) }, [p.model, p.baseURL])

  const save = async (extra: Record<string, unknown> = {}) => {
    const body: Record<string, unknown> = { model, ...extra }
    if (key.trim()) body.apiKey = key.trim()
    if (baseURL !== p.baseURL) body.baseURL = baseURL === p.defaultBaseURL ? '' : baseURL
    return api<LlmConfig>(`/api/settings/llm/${p.id}`, { method: 'PUT', json: body })
  }
  const onSave = async () => {
    setBusy('save'); setResult(null)
    try {
      const c = await save({ makeActive: true })
      setKey(''); onSaved(c)
      const me = c.providers.find(x => x.id === p.id)!
      if (!me.ready) { setResult({ ok: false, text: !me.model ? '已保存。请填写模型名称后才能使用' : '已保存。请填写密钥后才能使用' }); return }
      setBusy('test')
      const t = await api<{ ok: boolean; message: string }>(`/api/settings/llm/${p.id}/test`, { method: 'POST' })
      setResult({ ok: t.ok, text: t.ok ? `${t.message}，已设为默认模型` : t.message })
    } catch (e: any) { setResult({ ok: false, text: e.message + (e.recover ? '：' + e.recover : '') }) }
    finally { setBusy(null) }
  }
  const onTest = async () => {
    setBusy('test'); setResult(null)
    try { const t = await api<{ ok: boolean; message: string }>(`/api/settings/llm/${p.id}/test`, { method: 'POST' }); setResult({ ok: t.ok, text: t.message }) }
    catch (e: any) { setResult({ ok: false, text: e.message }) } finally { setBusy(null) }
  }
  const onList = async () => {
    setBusy('list')
    try {
      if (key.trim()) onSaved(await save())
      setKey('')
      const r = await api<{ models: string[] }>(`/api/settings/llm/${p.id}/models`)
      setModels(r.models); toast(`获取到 ${r.models.length} 个模型`, 'ok')
    } catch (e: any) { toast(e.message, 'bad') } finally { setBusy(null) }
  }
  const onClear = async () => {
    if (!confirm(`移除 ${p.label} 的密钥？`)) return
    try { onSaved(await api<LlmConfig>(`/api/settings/llm/${p.id}`, { method: 'PUT', json: { clearKey: true } })); toast('已移除密钥', 'ok') } catch (e: any) { toast(e.message, 'bad') }
  }

  return (
    <div>
      <button className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition hover:bg-white/[.06]" onClick={onToggle} aria-expanded={open}>
        <span className={`h-2 w-2 shrink-0 rounded-full ${p.ready ? 'bg-ok' : p.hasKey ? 'bg-warn' : 'bg-ink/15'}`} />
        <span className="flex-1 text-sm font-medium">{p.label}</span>
        {active && <span className="chip !h-6">默认</span>}
        <span className="hidden text-xs text-ink-3 sm:inline">{p.ready ? p.model : p.hasKey ? '缺少模型名称' : p.keyOptional ? '未配置' : '未填写密钥'}</span>
        <svg viewBox="0 0 24 24" className={`h-4 w-4 text-ink-3 transition-transform duration-300 ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden">
            <form className="grid gap-3 px-5 pb-5 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); onSave() }}>
              <label className="sm:col-span-2">
                <span className="label">API 密钥{p.keyOptional ? '（本地服务可留空）' : ''}</span>
                <div className="mt-1.5 flex gap-2">
                  <input type="password" autoComplete="off" spellCheck={false} className="field font-mono" value={key} onChange={e => setKey(e.target.value)}
                    placeholder={p.hasKey ? `已保存 ${p.keyMasked}${p.keyFromEnv ? '（来自 .env）' : ''}，输入新密钥可替换` : '粘贴密钥'} />
                  {p.hasKey && !p.keyFromEnv && <button type="button" className="btn btn-ghost shrink-0" onClick={onClear}>移除</button>}
                </div>
              </label>
              <label>
                <span className="label">模型名称</span>
                <input className="field mt-1.5 font-mono" list={`models-${p.id}`} value={model} onChange={e => setModel(e.target.value)} placeholder={p.defaultModel || '例如服务控制台中的模型 ID'} />
                <datalist id={`models-${p.id}`}>{models.map(m => <option key={m} value={m} />)}</datalist>
              </label>
              <label>
                <span className="label">接口地址</span>
                <input className="field mt-1.5 font-mono text-[13px]" value={baseURL} onChange={e => setBaseURL(e.target.value)} disabled={p.kind === 'anthropic'} />
              </label>
              <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                <button className="btn btn-primary" disabled={!!busy}>{busy === 'save' ? '保存中…' : busy === 'test' ? '测试连接…' : '保存并设为默认'}</button>
                <button type="button" className="btn btn-ghost" disabled={!!busy || !p.ready} onClick={onTest}>测试连接</button>
                <button type="button" className="btn btn-ghost" disabled={!!busy || (!p.hasKey && !key.trim() && !p.keyOptional)} onClick={onList}>{busy === 'list' ? '获取中…' : '获取模型列表'}</button>
                {p.site && <span className="text-xs text-ink-3">密钥获取：{p.site}</span>}
              </div>
              {result && <div className={`text-xs sm:col-span-2 ${result.ok ? 'text-emerald-300' : 'text-red-300'}`}>{result.text}</div>}
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
