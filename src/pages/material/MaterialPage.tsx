import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { motion, AnimatePresence } from 'motion/react'
import { usePoll, createTask, deleteMaterial, isActiveTask, renameMaterial } from '../../lib/api'
import { fmtBytes, fmtTime, PLATFORM_LABEL, seekUrl } from '../../lib/format'
import { Empty, ErrorNote, useToast } from '../../ui/bits'
import { ModelView } from '../../three/Views'
import { newInteract } from '../../three/interaction'
import { MaterialThumb } from '../Workspace'
import { Ctx, useMat as useContextSafe, type MatCtx } from './ctx'
import { MediaPreview, TaskRow, FileChip } from './common'
import { DownloadPanel, ConvertPanel, WatermarkPanel } from './MediaPanels'
import { SummaryPanel, SubtitlePanel } from './SummaryPanels'
import type { MaterialDetail, TaskType, ActionKey } from '../../../shared/types'
import type { ModelKey } from '../../three/models'

const TABS: { key: string; label: string; cap?: ActionKey; model?: ModelKey }[] = [
  { key: '', label: '概览' },
  { key: 'download', label: '下载', cap: 'download', model: 'video' },
  { key: 'summary', label: 'AI 总结', cap: 'summarize', model: 'summary' },
  { key: 'convert', label: '格式转换', cap: 'convert', model: 'convert' },
  { key: 'extract', label: '提取音轨', cap: 'extract', model: 'extract' },
  { key: 'subtitle', label: '字幕', cap: 'summarize', model: 'subtitle' },
  { key: 'watermark', label: '去水印', cap: 'watermark', model: 'video' },
]

/** 可编辑标题：点击铅笔或标题进入编辑，回车 / 失焦保存，Esc 取消 */
function EditableTitle({ id, title, onSaved }: { id: string; title: string; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(title)
  const toast = useToast()
  useEffect(() => { if (!editing) setV(title) }, [title, editing])
  const commit = async () => {
    const t = v.trim()
    setEditing(false)
    if (!t || t === title) { setV(title); return }
    try { await renameMaterial(id, t); toast('已重命名', 'ok'); await onSaved() } catch (e: any) { toast(e.message, 'bad'); setV(title) }
  }
  if (editing) {
    return <input autoFocus value={v} onChange={e => setV(e.target.value)} onBlur={commit} maxLength={120}
      onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setV(title); setEditing(false) } }}
      className="mt-1 w-full rounded-lg border border-[#A78BFA]/60 bg-white/[.06] px-2 py-0.5 text-lg font-semibold text-white outline-none" aria-label="素材标题" />
  }
  return (
    <button onClick={() => setEditing(true)} className="group mt-1.5 flex max-w-full items-center gap-2 text-left" title="点击重命名">
      <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-ink-3 opacity-60 transition group-hover:text-white group-hover:opacity-100" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
    </button>
  )
}

export default function MaterialPage() {
  const { id, tool = '' } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const mediaRef = useRef<HTMLMediaElement | null>(null)
  const { data: d, error, refresh } = usePoll<MaterialDetail>(id ? `/api/materials/${id}` : null, x => x.tasks.some(isActiveTask))

  const seek = useCallback((sec: number) => {
    const el = mediaRef.current
    if (el) { el.currentTime = sec; el.play().catch(() => {}); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return }
    const url = d && seekUrl(d.material.platform, d.material.url, sec)
    if (url) window.open(url, '_blank', 'noopener')
    else toast('原站播放器不支持定位，可先「获取源文件」在本页播放', 'info')
  }, [d, toast])

  const run = useCallback(async (type: TaskType, params: Record<string, unknown>) => {
    if (!d) return null
    try {
      const r = await createTask(d.material.id, type, params)
      if (r.reused) toast('同一操作正在执行，已沿用该任务', 'info')
      await refresh()
      return r.task
    } catch (e: any) { toast(e.message, 'bad'); return null }
  }, [d, refresh, toast])

  if (error && !d) return <div className="mx-auto max-w-3xl px-5 pt-36"><ErrorNote error={error} /><Link to="/workspace" className="btn btn-ghost mt-4">返回工作台</Link></div>
  if (!d) return <div className="mx-auto max-w-6xl px-5 pt-32"><div className="h-28 animate-pulse rounded-[28px] bg-white/[.06]" /><div className="mt-6 h-96 animate-pulse rounded-[28px] bg-white/[.06]" /></div>

  const m = d.material
  const ctx: MatCtx = { d: d as any, refresh, mediaRef, seek, run }
  const tabs = TABS.filter(t => !(t.key === 'extract' && m.mediaKind === 'audio') && !(t.key === 'watermark' && !m.hasVideo))
  const active = tabs.find(t => t.key === tool) || tabs[0]
  const wide = active.key === 'summary' || active.key === 'subtitle'

  return (
    <Ctx.Provider value={ctx}>
      <div className="mx-auto max-w-[1480px] px-5 pb-24 pt-28 md:px-8">
        {/* 素材卡 */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="glass flex flex-wrap items-center gap-4 rounded-[28px] p-4 sm:flex-nowrap">
          <MaterialThumb m={m} className="h-16 w-24" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><span className="chip !h-6">{PLATFORM_LABEL[m.platform]}</span><span className="chip !h-6 !bg-ink/5 !text-ink-2">{m.mediaKind === 'audio' ? '音频' : '视频'}</span></div>
            <EditableTitle id={m.id} title={m.title} onSaved={refresh} />
            <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-3">
              <span>时长 {fmtTime(m.durationSec)}</span>
              {m.width && m.height ? <span>{m.width}×{m.height}</span> : null}
              {m.videoCodec && <span>{m.videoCodec.toUpperCase()}</span>}
              {m.audioCodec && <span>{m.audioCodec.toUpperCase()}</span>}
              {m.sizeBytes ? <span>{fmtBytes(m.sizeBytes)}</span> : null}
              {m.artist && <span>{m.artist}</span>}
            </div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={async () => { if (!confirm('删除素材及其所有任务和产物？此操作不可撤销。')) return; await deleteMaterial(m.id); toast('素材已删除', 'ok'); nav('/workspace') }}>删除</button>
        </motion.div>

        {/* 工具切换 */}
        <div className="scroll-thin mt-5 flex gap-1 overflow-x-auto pb-1">
          {tabs.map(t => {
            const ok = !t.cap || m.capabilities[t.cap].ok
            const on = t.key === active.key
            return (
              <Link key={t.key} to={`/m/${m.id}${t.key ? '/' + t.key : ''}`} title={ok ? undefined : m.capabilities[t.cap!].reason}
                className={`relative shrink-0 rounded-full px-4 py-2 text-sm transition ${on ? 'text-ink' : ok ? 'text-ink-2 hover:text-ink' : 'text-ink-3/70'}`}>
                {on && <motion.span layoutId="mat-tab" className="absolute inset-0 rounded-full bg-white/10 shadow-[0_2px_10px_rgba(36,33,56,.08)]" transition={{ type: 'spring', stiffness: 400, damping: 30 }} />}
                <span className="relative">{t.label}{!ok && <span className="ml-1 text-[10px]">·不可用</span>}</span>
              </Link>
            )
          })}
        </div>

        <AnimatePresence mode="wait">
          <motion.div key={active.key} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className="mt-5">
            {active.key === '' && <Overview />}
            {wide && active.key === 'summary' && <SummaryPanel />}
            {wide && active.key === 'subtitle' && <SubtitlePanel />}
            {!wide && active.key !== '' && (
              <ToolLayout model={active.model!}>
                {active.key === 'download' && <DownloadPanel />}
                {active.key === 'convert' && <ConvertPanel mode="convert" />}
                {active.key === 'extract' && <ConvertPanel mode="extract" />}
                {active.key === 'watermark' && <WatermarkPanel />}
              </ToolLayout>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  )
}

/** 统一工具工作台：左侧媒体预览 + 3D 模型，右侧参数与操作面板 */
function ToolLayout({ model, children }: { model: ModelKey; children: React.ReactNode }) {
  const ix = useRef(newInteract())
  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
      <div className="space-y-4 lg:sticky lg:top-24 lg:self-start">
        <MediaPreview />
        <div className="relative hidden h-56 overflow-hidden rounded-[28px] bg-gradient-to-br from-white/[.10] to-dream/10 ring-1 ring-white/80 lg:block"
          onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); ix.current.x = ((e.clientX - r.left) / r.width) * 2 - 1; ix.current.y = ((e.clientY - r.top) / r.height) * 2 - 1 }}
          onPointerEnter={() => (ix.current.hover = true)} onPointerLeave={() => Object.assign(ix.current, { hover: false, x: 0, y: 0 })}>
          <ModelView kind={model} ix={ix} className="absolute inset-0" z={6.6} />
        </div>
      </div>
      <div className="panel p-6">{children}</div>
    </div>
  )
}

function Overview() {
  const { d } = useContextSafe()
  const m = d.material
  const outputs = d.files.filter(f => f.role === 'output')
  const actions = TABS.filter(t => t.key && t.cap && !(t.key === 'extract' && m.mediaKind === 'audio') && !(t.key === 'watermark' && !m.hasVideo))
  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
      <div className="space-y-6">
        <MediaPreview />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {actions.map(a => {
            const cap = m.capabilities[a.cap!]
            return (
              <Link key={a.key} to={`/m/${m.id}/${a.key}`} className={`panel group p-4 transition-all duration-500 [transition-timing-function:var(--ease-spring)] hover:-translate-y-1 hover:shadow-[var(--shadow-lift)] ${cap.ok ? '' : 'opacity-60'}`}>
                <div className="text-sm font-medium">{a.label}</div>
                <div className="mt-1 line-clamp-2 text-xs text-ink-3">{cap.ok ? '可用' : cap.reason}</div>
              </Link>
            )
          })}
        </div>
      </div>
      <div className="space-y-6">
        <div className="panel p-5">
          <div className="label mb-3">任务</div>
          {d.tasks.length ? <div className="space-y-2.5">{d.tasks.slice(0, 10).map(t => <TaskRow key={t.id} t={t} />)}</div> : <Empty title="还没有任务">选择左侧的操作开始处理，同一素材的下载、总结、转换可以同时进行。</Empty>}
        </div>
        {outputs.length > 0 && (
          <div className="panel p-5">
            <div className="label mb-3">产物（{outputs.length}）</div>
            <div className="space-y-2">{outputs.map(f => <FileChip key={f.id} f={f} />)}</div>
          </div>
        )}
      </div>
    </div>
  )
}
