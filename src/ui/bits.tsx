import { motion, AnimatePresence } from 'motion/react'
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import type { Task, TaskStatus, TaskType } from '../../shared/types'

export const spring = { type: 'spring', stiffness: 380, damping: 26, mass: 0.8 } as const
export const softIn = { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } } as const

/** 进度条：progress 为 null 时显示不确定状态，不伪造百分比 */
export function Progress({ value, status, className = '' }: { value: number | null; status?: TaskStatus; className?: string }) {
  const color = status === 'failed' ? 'bg-bad' : status === 'partial' ? 'bg-warn' : status === 'done' ? 'bg-ok' : status === 'canceled' ? 'bg-ink-3' : ''
  const active = status === 'running' || status === 'queued'
  return (
    <div className={`relative h-1.5 overflow-hidden rounded-full bg-ink/6 ${className}`}>
      {value !== null || !active ? (
        <motion.div
          className={`absolute inset-y-0 left-0 rounded-full ${color || 'bg-gradient-to-r from-glacier via-dream to-sakura'}`}
          initial={false}
          animate={{ width: `${Math.round((value ?? (status === 'done' ? 1 : 0)) * 100)}%` }}
          transition={{ type: 'spring', stiffness: 120, damping: 24 }}
        />
      ) : <div className="indeterminate absolute inset-0" />}
    </div>
  )
}

const STATUS: Record<TaskStatus, { label: string; cls: string }> = {
  queued: { label: '排队中', cls: 'bg-ink/6 text-ink-2' },
  running: { label: '处理中', cls: 'bg-dream/15 text-[#C9BCFF]' },
  done: { label: '已完成', cls: 'bg-ok/15 text-emerald-300' },
  partial: { label: '部分完成', cls: 'bg-warn/15 text-amber-200' },
  failed: { label: '失败', cls: 'bg-bad/15 text-red-300' },
  canceled: { label: '已取消', cls: 'bg-ink/6 text-ink-3' },
}
export function StatusPill({ task }: { task: Pick<Task, 'status' | 'stageLabel'> }) {
  const s = STATUS[task.status]
  return (
    <span className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium ${s.cls}`}>
      {task.status === 'running' && <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-dream opacity-60" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-dream" /></span>}
      {task.status === 'running' ? task.stageLabel : s.label}
    </span>
  )
}

export function TaskGlyph({ type, className = 'h-10 w-10' }: { type: TaskType; className?: string }) {
  const map: Record<TaskType, { bg: string; path: ReactNode }> = {
    download: { bg: 'from-[#C4B5FD] to-[#8B6CF6]', path: <path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" /> },
    convert: { bg: 'from-[#BFDBFE] to-[#60A5FA]', path: <path d="M7 7h11l-3-3M17 17H6l3 3" /> },
    extract_audio: { bg: 'from-[#A5F3FC] to-[#7DD3FC]', path: <path d="M6 10v4M10 7v10M14 9v6M18 11v2" /> },
    summarize: { bg: 'from-[#DDD6FE] to-[#F9A8D4]', path: <path d="M12 3l4 7-4 11-4-11z" /> },
    watermark: { bg: 'from-[#FBCFE8] to-[#F472B6]', path: <path d="M4 4h16v16H4zM8 15l3-3 2 2 3-4" /> },
    transcribe: { bg: 'from-[#93C5FD] to-[#8E7CFF]', path: <path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4" /> },
    translate: { bg: 'from-[#A7F3D0] to-[#5B8CFF]', path: <path d="M4 5h8M8 3v2M5.5 5c.8 3 3 5.5 6.5 7M11 5c-1 3-3.5 6-7 8M13 21l4.5-10L22 21M14.5 18h6" /> },
    mindmap: { bg: 'from-[#C4B5FD] to-[#5B8CFF]', path: <path d="M12 12h4M12 12 8 7M12 12l-4 5M16 12h4M3 7h5M3 17h5M18 9v6" /> },
    article: { bg: 'from-[#F9A8D4] to-[#8E7CFF]', path: <path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5" /> },
  }
  const m = map[type]
  return (
    <div className={`grid shrink-0 place-items-center rounded-2xl bg-gradient-to-br ${m.bg} text-white shadow-[inset_0_1px_0_rgba(255,255,255,.5),0_8px_20px_-8px_rgba(124,92,220,.6)] ${className}`}>
      <svg viewBox="0 0 24 24" className="h-1/2 w-1/2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{m.path}</svg>
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid place-items-center rounded-3xl border border-dashed border-ink/10 px-6 py-14 text-center">
      <div className="mb-2 text-[15px] font-medium text-ink">{title}</div>
      <div className="max-w-md text-sm text-ink-3">{children}</div>
    </div>
  )
}

export function ErrorNote({ error, onRetry }: { error: { message: string; recover?: string } | null | undefined; onRetry?: () => void }) {
  if (!error) return null
  return (
    <motion.div {...softIn} className="flex items-start gap-3 rounded-2xl border border-bad/20 bg-bad/6 px-4 py-3 text-sm">
      <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-bad/80 text-[11px] font-bold text-white">!</span>
      <div className="flex-1">
        <div className="font-medium text-red-300">{error.message}</div>
        {error.recover && <div className="mt-0.5 text-red-300/80">{error.recover}</div>}
      </div>
      {onRetry && <button className="btn btn-ghost btn-sm" onClick={onRetry}>重试</button>}
    </motion.div>
  )
}

// ---------- Toast ----------
type ToastItem = { id: number; text: string; tone: 'ok' | 'bad' | 'info' }
const ToastCtx = createContext<(text: string, tone?: ToastItem['tone']) => void>(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastHost({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const push = useCallback((text: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.random()
    setItems(x => [...x, { id, text, tone }])
    setTimeout(() => setItems(x => x.filter(i => i.id !== id)), 3200)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-6 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2">
        <AnimatePresence>
          {items.map(i => (
            <motion.div key={i.id} initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }} transition={spring}
              className="glass pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2.5 text-sm">
              <span className={`h-2 w-2 rounded-full ${i.tone === 'ok' ? 'bg-ok' : i.tone === 'bad' ? 'bg-bad' : 'bg-dream'}`} />{i.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  )
}

export function Section({ title, sub, right, children, className = '' }: { title: string; sub?: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {sub && <p className="mt-0.5 text-sm text-ink-2">{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  )
}

export function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs ${ok ? 'text-emerald-300' : 'text-ink-3'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-ok' : 'bg-ink/20'}`} />{children}
    </span>
  )
}
