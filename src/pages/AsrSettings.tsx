import { useEffect, useState } from 'react'
import { api, ApiError } from '../lib/api'
import { useToast } from '../ui/bits'

interface AsrView {
  mode: 'local' | 'cloud' | null; ready: boolean; label: string
  local: { model: string; mirror: boolean; python: boolean; installed: boolean; version?: string; models: { id: string; label: string; downloaded: boolean }[] }
  cloud: { provider: string; baseURL: string; model: string; hasKey: boolean; keyMasked: string; keyFromLlm: boolean }
  presets: { id: string; label: string; baseURL: string; model: string; site: string }[]
}

/** 语音识别：无字幕的素材靠它生成带时间轴的原文，再做总结、问答与字幕导出 */
export function AsrSettings() {
  const toast = useToast()
  const [c, setC] = useState<AsrView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [key, setKey] = useState('')
  const [model, setModel] = useState('')
  const [baseURL, setBaseURL] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const apply = (v: AsrView) => { setC(v); setModel(v.cloud.model); setBaseURL(v.cloud.baseURL) }
  useEffect(() => { api<AsrView>('/api/settings/asr').then(apply).catch((e: ApiError) => setErr(e.message)) }, [])
  const put = async (body: Record<string, unknown>, msg?: string) => {
    try { const v = await api<AsrView>('/api/settings/asr', { method: 'PUT', json: body }); apply(v); if (msg) toast(msg, 'ok'); return v }
    catch (e: any) { toast(e.message, 'bad'); return null }
  }
  if (err) return <div className="px-5 py-4 text-sm text-red-300">{err}</div>
  if (!c) return <div className="px-5 py-4 text-sm text-ink-3">读取中…</div>
  const preset = c.presets.find(p => p.id === c.cloud.provider)

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium"><span className={`h-2 w-2 rounded-full ${c.ready ? 'bg-ok' : 'bg-white/25'}`} />当前：{c.label}</div>
          <div className="mt-0.5 text-xs text-ink-3">素材没有字幕时（包括字幕烧录在画面里的视频），用语音识别生成带时间轴的原文。</div>
        </div>
        <div className="seg">
          {([[null, '关闭'], ['local', '本地 Whisper'], ['cloud', '云服务']] as const).map(([m, l]) => (
            <button key={String(m)} data-on={c.mode === m} onClick={() => put({ mode: m }, m ? `已切换为${l}` : '已关闭语音识别')}>{l}</button>
          ))}
        </div>
      </div>

      {c.mode === 'local' && (
        <div className="space-y-4 border-t border-white/[.06] px-5 py-4">
          <div className={`rounded-2xl px-4 py-3 text-sm ${c.local.installed ? 'bg-emerald-400/10 text-emerald-200' : 'bg-amber-400/10 text-amber-100'}`}>
            {c.local.installed
              ? <>faster-whisper {c.local.version} 已就绪。音频只在本机处理，不上传任何服务。</>
              : !c.local.python ? <>没有找到 Python。请先安装 Python 3.9 及以上版本。</>
                : <>尚未安装本地识别组件。在项目目录运行 <code className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-xs">py -3 -m pip install faster-whisper</code>，然后点「重新检测」。</>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className="label">模型</span>
              <select className="field mt-1.5" value={c.local.model} onChange={e => put({ localModel: e.target.value }, '已切换模型')}>
                {c.local.models.map(m => <option key={m.id} value={m.id}>{m.label}{m.downloaded ? ' · 已下载' : ''}</option>)}
              </select>
            </label>
            <label className="flex items-end gap-3 pb-2.5">
              <input type="checkbox" className="h-4 w-4 accent-[#8E7CFF]" checked={c.local.mirror} onChange={e => put({ mirror: e.target.checked })} />
              <span className="text-sm text-ink-2">首次下载模型使用国内镜像（hf-mirror.com）</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={async () => { setBusy('re'); try { apply(await api('/api/settings/asr/recheck', { method: 'POST' })) } finally { setBusy(null) } }}>{busy === 're' ? '检测中…' : '重新检测'}</button>
            <span className="text-xs text-ink-3">首次识别会自动下载所选模型；16 核 CPU 上 small 模型处理 2 分钟音频约需半分钟到一分钟。</span>
          </div>
        </div>
      )}

      {c.mode === 'cloud' && (
        <form className="grid gap-3 border-t border-white/[.06] px-5 py-4 sm:grid-cols-2" onSubmit={async e => {
          e.preventDefault(); setBusy('save'); setResult(null)
          const v = await put({ apiKey: key || undefined, model, baseURL: baseURL === preset?.baseURL ? '' : baseURL })
          setKey('')
          if (v) { setBusy('test'); try { const t = await api<{ ok: boolean; message: string }>('/api/settings/asr/test', { method: 'POST' }); setResult({ ok: t.ok, text: t.message }) } catch (x: any) { setResult({ ok: false, text: x.message }) } }
          setBusy(null)
        }}>
          <label className="sm:col-span-2">
            <span className="label">服务</span>
            <select className="field mt-1.5" value={c.cloud.provider} onChange={e => put({ provider: e.target.value })}>
              {c.presets.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <label className="sm:col-span-2">
            <span className="label">API 密钥</span>
            <input type="password" autoComplete="off" spellCheck={false} className="field mt-1.5 font-mono" value={key} onChange={e => setKey(e.target.value)}
              placeholder={c.cloud.hasKey ? `已保存 ${c.cloud.keyMasked}${c.cloud.keyFromLlm ? '（沿用 AI 模型中的同一服务密钥）' : ''}，输入新密钥可替换` : '粘贴密钥'} />
          </label>
          <label>
            <span className="label">模型</span>
            <input className="field mt-1.5 font-mono" value={model} onChange={e => setModel(e.target.value)} placeholder={preset?.model} />
          </label>
          <label>
            <span className="label">接口地址</span>
            <input className="field mt-1.5 font-mono text-[13px]" value={baseURL} onChange={e => setBaseURL(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <button className="btn btn-primary" disabled={!!busy}>{busy === 'save' ? '保存中…' : busy === 'test' ? '测试连接…' : '保存并测试'}</button>
            {preset?.site && <span className="text-xs text-ink-3">密钥获取：{preset.site}</span>}
          </div>
          {result && <div className={`text-xs sm:col-span-2 ${result.ok ? 'text-emerald-300' : 'text-red-300'}`}>{result.text}</div>}
          <div className="text-[11px] leading-relaxed text-ink-3 sm:col-span-2">云服务会收到素材的音频。只返回文字的服务（如 SenseVoice）按 30 秒分片识别，时间轴精确到片段内按字数分配。</div>
        </form>
      )}
    </div>
  )
}
