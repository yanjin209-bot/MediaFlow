import { motion, AnimatePresence } from 'motion/react'
import { Link } from 'react-router-dom'
import { useMat } from './ctx'
import { cancelTask, fileUrl, retryTask, isActiveTask } from '../../lib/api'
import { fmtBytes, fmtTime, TASK_LABEL, seekUrl } from '../../lib/format'
import { Progress, StatusPill, TaskGlyph, useToast } from '../../ui/bits'
import type { FileRec, Task } from '../../../shared/types'

/** 素材预览：有本地源文件时直接播放（支持时间戳定位），否则显示封面与原站链接 */
export function MediaPreview({ tall = false }: { tall?: boolean }) {
  const { d, mediaRef, run } = useMat()
  const m = d.material
  const src = m.localFileId ? d.files.find(f => f.id === m.localFileId && !f.expired) : null
  const fetching = d.tasks.find(t => t.type === 'download' && isActiveTask(t))
  if (src) {
    return m.mediaKind === 'audio' || src.kind === 'audio' ? (
      <div className="panel overflow-hidden p-5">
        <div className="mb-4 flex items-center gap-3">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-sakura/60 to-dream/60 text-white">♪</div>
          <div className="min-w-0"><div className="truncate font-medium">{m.title}</div><div className="text-xs text-ink-3">{m.artist || '未知艺术家'} · {fmtTime(m.durationSec)}</div></div>
        </div>
        <audio ref={mediaRef as any} controls preload="metadata" src={fileUrl(src.id, true)} className="w-full" />
      </div>
    ) : (
      <div className="overflow-hidden rounded-[24px] bg-[#7B6CFF] shadow-[var(--shadow-lift)]">
        <video ref={mediaRef as any} controls preload="metadata" playsInline src={fileUrl(src.id, true)} className={`w-full bg-black object-contain ${tall ? 'max-h-[62vh]' : 'max-h-[48vh]'}`} />
      </div>
    )
  }
  const link = seekUrl(m.platform, m.url, 0) || m.url
  return (
    <div className="panel relative overflow-hidden">
      {m.thumbnail ? <img src={m.thumbnail} alt="" referrerPolicy="no-referrer" className="aspect-video w-full object-cover" /> : <div className="aspect-video w-full bg-gradient-to-br from-glacier/40 via-dream/30 to-sakura/40" />}
      <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-2 bg-gradient-to-t from-black/55 to-transparent p-4 pt-12">
        {m.capabilities.download.ok && (
          <button className="btn btn-sm bg-white/[.06] text-ink" disabled={!!fetching} onClick={() => run('download', { formatId: m.formats.find(f => !f.audioOnly)?.id || m.formats[0]?.id })}>
            {fetching ? `获取中 ${fetching.progress !== null ? Math.round(fetching.progress * 100) + '%' : '…'}` : '获取源文件以在本页播放'}
          </button>
        )}
        {link && <a href={link} target="_blank" rel="noreferrer" className="btn btn-sm bg-white/20 text-white backdrop-blur">在原站打开 ↗</a>}
      </div>
    </div>
  )
}

export function FileChip({ f }: { f: FileRec & { expired?: boolean } }) {
  const meta = [f.ext.toUpperCase(), f.width ? `${f.width}×${f.height}` : null, f.bitrateKbps ? `${f.bitrateKbps} kbps` : null, f.durationSec ? fmtTime(f.durationSec) : null, fmtBytes(f.sizeBytes)].filter(Boolean).join(' · ')
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-white/[.06] px-3 py-2 ring-1 ring-ink/5">
      <div className={`grid h-8 w-8 place-items-center rounded-xl text-[10px] font-bold text-white ${f.kind === 'audio' ? 'bg-gradient-to-br from-sakura to-dream' : 'bg-gradient-to-br from-glacier to-dream'}`}>{f.ext.toUpperCase().slice(0, 4)}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">{f.name}</div>
        <div className="truncate text-[11px] text-ink-3">{meta}</div>
      </div>
      {f.expired ? <span className="text-xs text-ink-3">已过期</span> : (
        <>
          <a href={fileUrl(f.id, true)} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm hidden sm:inline-flex">预览</a>
          <a href={fileUrl(f.id)} className="btn btn-primary btn-sm">下载</a>
        </>
      )}
    </div>
  )
}

export function TaskRow({ t, compact = false }: { t: Task; compact?: boolean }) {
  const { d, refresh } = useMat()
  const toast = useToast()
  const outs = t.outputFileIds.map(id => d.files.find(f => f.id === id)).filter(Boolean) as (FileRec & { expired?: boolean })[]
  const expired = outs.some(f => f.expired)
  const act = async (fn: () => Promise<any>, msg: string) => { try { await fn(); toast(msg, 'ok'); refresh() } catch (e: any) { toast(e.message, 'bad') } }
  const p = t.params as any
  const desc = t.type === 'convert' || t.type === 'extract_audio' ? `→ ${String(p.target).toUpperCase()}${p.height ? ` ${p.height}p` : ''}${p.bitrateKbps ? ` ${p.bitrateKbps}kbps` : ''}`
    : t.type === 'download' ? d.material.formats.find(f => f.id === p.formatId)?.label || ''
      : t.type === 'summarize' ? (p.lang as string) : t.type === 'watermark' ? '固定区域' : ''
  return (
    <motion.div layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl bg-white/[.06] p-3.5 ring-1 ring-ink/5">
      <div className="flex items-center gap-3">
        <TaskGlyph type={t.type} className="h-9 w-9" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm"><span className="font-medium">{TASK_LABEL[t.type]}</span><span className="truncate text-ink-3">{desc}</span></div>
          {!compact && (t.message || t.error) && <div className={`mt-0.5 truncate text-xs ${t.error ? 'text-red-300' : 'text-ink-3'}`}>{t.error ? `${t.error.message}${t.error.recover ? ' · ' + t.error.recover : ''}` : t.message}</div>}
        </div>
        <StatusPill task={t} />
        <div className="flex gap-1.5">
          {isActiveTask(t) && <button className="btn btn-ghost btn-sm" onClick={() => act(() => cancelTask(t.id), '已取消')}>取消</button>}
          {(t.status === 'failed' || t.status === 'canceled') && <button className="btn btn-ghost btn-sm" onClick={() => act(() => retryTask(t.id), '已重新提交')}>重试</button>}
          {t.status === 'partial' && <button className="btn btn-ghost btn-sm" onClick={() => act(() => retryTask(t.id), '仅重试摘要')}>仅重试摘要</button>}
          {t.status === 'done' && expired && <button className="btn btn-ghost btn-sm" onClick={() => act(() => retryTask(t.id), '重新获取中')}>重新获取</button>}
        </div>
      </div>
      {isActiveTask(t) && <Progress value={t.progress} status={t.status} className="mt-3" />}
      <AnimatePresence>
        {t.status === 'done' && outs.length > 0 && !compact && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="mt-3 space-y-2">
            {outs.map(f => <FileChip key={f.id} f={f} />)}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

export function TaskStack({ types, title = '本素材的任务' }: { types: Task['type'][]; title?: string }) {
  const { d } = useMat()
  const list = d.tasks.filter(t => types.includes(t.type))
  if (!list.length) return null
  return (
    <div className="mt-6">
      <div className="label mb-2.5">{title}</div>
      <div className="space-y-2.5">{list.slice(0, 8).map(t => <TaskRow key={t.id} t={t} />)}</div>
      {list.length > 8 && <Link to="/tasks" className="mt-2 block text-center text-xs text-ink-3">在任务中心查看全部</Link>}
    </div>
  )
}

export function Unavailable({ reason }: { reason?: string }) {
  return <div className="rounded-2xl bg-ink/4 px-4 py-3 text-sm text-ink-2">当前不可用：{reason || '该素材不支持此操作'}</div>
}

export function Option({ on, onClick, title, sub, disabled, right }: { on: boolean; onClick: () => void; title: string; sub?: string; disabled?: boolean; right?: React.ReactNode }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left ring-1 transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-45 ${on ? 'bg-white/10 ring-dream/50 shadow-[0_6px_20px_-10px_rgba(139,108,246,.6)]' : 'bg-white/[.06] ring-ink/6 hover:bg-white/[.06]'}`}>
      <span className={`grid h-4.5 w-4.5 shrink-0 place-items-center rounded-full ring-2 ${on ? 'ring-dream' : 'ring-ink/15'}`} style={{ width: 18, height: 18 }}>{on && <span className="h-2 w-2 rounded-full bg-dream" />}</span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{title}</span>{sub && <span className="block text-xs text-ink-3">{sub}</span>}</span>
      {right}
    </button>
  )
}
