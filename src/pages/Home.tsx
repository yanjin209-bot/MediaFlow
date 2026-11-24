import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'motion/react'
import { useIngest, UploadProgress, ACCEPT_FILES } from '../ui/SmartInput'
import { ErrorNote, spring, useToast } from '../ui/bits'
import { usePoll, isActiveTask, retryTask, deleteTask, type TaskWithMaterial } from '../lib/api'
import { fmtTime, TASK_LABEL } from '../lib/format'
import { ModelView } from '../three/Views'
import { newInteract } from '../three/interaction'
import type { ToolRoute } from '../ui/tools'
import type { ModelKey } from '../three/models'

const ease = [0.22, 1, 0.36, 1] as const

const TABS: { id: ToolRoute; label: string; icon: React.ReactNode }[] = [
  { id: 'summary', label: '视频总结', icon: <><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m10 9.5 4.5 2.5-4.5 2.5z" /></> },
  { id: 'download', label: '视频下载', icon: <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14" /> },
  { id: 'convert', label: '格式转换', icon: <path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5" /> },
  { id: 'music', label: '音乐下载', icon: <><path d="M9 18V5l11-2v13" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></> },
]

/** 主工作卡：选择操作 → 粘贴链接或上传文件 */
function WorkbenchCard() {
  const { text, saveDraft, tool, setTool, busy, drag, upload, done, err, fileRef, submitText, submitFile, cancelUpload, dropProps } = useIngest('summary')
  return (
    <motion.section initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.15, ease }}
      className="glass rounded-[30px] p-3 sm:p-5" {...dropProps}>
      {/* 操作选项卡 */}
      <div role="tablist" aria-label="处理方式" className="grid grid-cols-2 gap-1 rounded-[22px] bg-white/[.04] p-1 sm:grid-cols-4">
        {TABS.map(t => {
          const on = tool === t.id
          return (
            <button key={t.id} role="tab" aria-selected={on} onClick={() => setTool(t.id)}
              className={`relative flex h-12 items-center justify-center gap-2 rounded-[18px] text-[15px] transition-colors duration-300 ${on ? 'font-semibold text-white' : 'text-ink-2 hover:text-white'}`}>
              {on && <motion.span layoutId="wb-tab" transition={spring} className="absolute inset-0 rounded-[18px] border border-white/20 bg-gradient-to-r from-[#7C8CFF]/80 to-[#9A7CFF]/70 shadow-[inset_0_1px_0_rgba(255,255,255,.3),0_10px_30px_-10px_rgba(120,110,255,.9)]" />}
              <svg viewBox="0 0 24 24" className="relative h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{t.icon}</svg>
              <span className="relative">{t.label}</span>
            </button>
          )
        })}
      </div>

      {/* 链接输入 */}
      <form className="mt-4 flex items-center gap-2 rounded-full border border-white/12 bg-white/[.05] p-1.5 pl-5 transition focus-within:border-[#A78BFA]/70 focus-within:bg-white/[.08] focus-within:shadow-[0_0_0_4px_rgba(167,139,250,.15)]"
        onSubmit={e => { e.preventDefault(); submitText() }}>
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-ink-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></svg>
        <input value={text} onChange={e => saveDraft(e.target.value)} aria-label="链接或分享文案"
          onPaste={e => { const f = e.clipboardData.files?.[0]; if (f) { e.preventDefault(); submitFile(f) } }}
          placeholder="粘贴视频 / 音乐链接，或拖入本地文件…" className="h-12 min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3" />
        <button type="submit" disabled={!text.trim() || busy} className="btn btn-primary h-12 shrink-0 px-5 text-[15px] sm:px-7">
          {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <>开始解析 <span aria-hidden>→</span></>}
        </button>
      </form>

      {/* 上传区 */}
      <motion.div animate={{ borderColor: drag ? 'rgba(167,139,250,.9)' : 'rgba(255,255,255,.18)', backgroundColor: drag ? 'rgba(142,124,255,.12)' : 'rgba(255,255,255,.02)' }}
        className="relative mt-4 overflow-hidden rounded-[22px] border-2 border-dashed">
        <AnimatePresence mode="wait">
          {upload ? (
            <motion.div key="up" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="py-7"><UploadProgress upload={upload} done={done} onCancel={cancelUpload} /></motion.div>
          ) : (
            <motion.button key="drop" type="button" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => fileRef.current?.click()}
              className="group flex w-full flex-col items-center px-4 py-8 text-center">
              <motion.svg viewBox="0 0 48 40" className="h-12 w-14" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" animate={drag ? { y: -4, scale: 1.08 } : { y: 0, scale: 1 }} transition={spring}>
                <defs><linearGradient id="up-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8FB8FF" /><stop offset="1" stopColor="#A78BFA" /></linearGradient></defs>
                <path d="M14 32H11a8 8 0 0 1-1-16 11 11 0 0 1 21-3 8.5 8.5 0 0 1 6 19h-3" stroke="url(#up-g)" />
                <path d="M24 36V20m0 0-5.5 5.5M24 20l5.5 5.5" stroke="url(#up-g)" />
              </motion.svg>
              <span className="mt-3 text-[15px] font-semibold text-white">{drag ? '松开即可上传' : '点击上传或拖拽文件至此'}</span>
              <span className="mt-1.5 text-xs text-ink-3">支持 MP4 / MOV / WebM / MP3 / WAV / M4A / FLAC</span>
            </motion.button>
          )}
        </AnimatePresence>
      </motion.div>
      <input ref={fileRef} type="file" accept={ACCEPT_FILES} hidden onChange={e => { const f = e.target.files?.[0]; if (f) submitFile(f); e.target.value = '' }} />
      <AnimatePresence>{err && <div className="mt-3"><ErrorNote error={err} /></div>}</AnimatePresence>
    </motion.section>
  )
}

function Thumb({ t }: { t: TaskWithMaterial }) {
  const m = t.material
  const [broken, setBroken] = useState(false)
  const src = m?.thumbnail || (m?.hasFrame ? `/api/materials/${m.id}/frame?t=1` : null)
  return (
    <div className="relative h-[72px] w-[100px] shrink-0 overflow-hidden rounded-2xl bg-gradient-to-br from-[#3B3F8F] to-[#5A3E9E] ring-1 ring-white/10">
      {src && !broken ? <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full object-cover" /> : (
        <div className="grid h-full place-items-center">
          <svg viewBox="0 0 40 24" className="h-8 w-12" aria-hidden>
            {[3, 7, 11, 15, 19, 23, 27, 31, 35].map((x, i) => { const h = [6, 12, 18, 22, 14, 20, 10, 16, 6][i]; return <rect key={x} x={x} y={12 - h / 2} width="2.4" height={h} rx="1.2" fill={i % 2 ? '#C9B8FF' : '#8FB8FF'} /> })}
          </svg>
        </div>
      )}
      {m?.mediaKind === 'video' && src && !broken && <span className="absolute inset-0 grid place-items-center"><span className="grid h-7 w-7 place-items-center rounded-full bg-black/35 backdrop-blur"><svg viewBox="0 0 24 24" className="ml-0.5 h-3.5 w-3.5" fill="white"><path d="M8 5v14l11-7z" /></svg></span></span>}
      {m?.durationSec ? <span className="absolute bottom-1 right-1 rounded-md bg-black/55 px-1.5 py-0.5 font-mono text-[10px] text-white">{fmtTime(m.durationSec)}</span> : null}
    </div>
  )
}

function TaskMenu({ t, onChanged }: { t: TaskWithMaterial; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const nav = useNavigate()
  const toast = useToast()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const f = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('mousedown', f); return () => removeEventListener('mousedown', f)
  }, [open])
  const act = async (fn: () => Promise<any>, msg: string) => { setOpen(false); try { await fn(); toast(msg, 'ok'); onChanged() } catch (e: any) { toast(e.message, 'bad') } }
  return (
    <div ref={ref} className="relative">
      <button onClick={e => { e.preventDefault(); setOpen(o => !o) }} className="grid h-8 w-8 place-items-center rounded-full text-ink-3 transition hover:bg-white/10 hover:text-white" aria-label="更多操作" aria-expanded={open}>
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor"><circle cx="12" cy="5" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="12" cy="19" r="1.8" /></svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, scale: 0.95, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.15 }}
            className="absolute right-0 top-9 z-20 w-36 overflow-hidden rounded-2xl border border-white/12 bg-[#221F4F]/95 p-1 shadow-2xl backdrop-blur-xl">
            {t.material && <button className="block w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-white/10" onClick={() => nav(`/m/${t.material!.id}${t.type === 'summarize' ? '/summary' : ''}`)}>打开素材</button>}
            {(t.status === 'failed' || t.status === 'canceled' || t.status === 'partial') && <button className="block w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-white/10" onClick={() => act(() => retryTask(t.id), '已重新提交')}>重试</button>}
            {!isActiveTask(t) && <button className="block w-full rounded-xl px-3 py-2 text-left text-sm text-red-300 hover:bg-white/10" onClick={() => { if (confirm('删除该任务及其产物？')) act(() => deleteTask(t.id), '已删除') }}>删除</button>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function StatusLine({ t }: { t: TaskWithMaterial }) {
  if (t.status === 'done') return <span className="inline-flex h-7 items-center gap-1 rounded-full bg-emerald-400/15 px-2.5 text-xs font-medium text-emerald-300"><svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="3"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>已完成</span>
  if (t.status === 'partial') return <span className="inline-flex h-7 items-center rounded-full bg-amber-400/15 px-2.5 text-xs font-medium text-amber-200">部分完成</span>
  if (t.status === 'failed') return <span className="inline-flex h-7 items-center rounded-full bg-red-400/15 px-2.5 text-xs font-medium text-red-300">失败</span>
  if (t.status === 'canceled') return <span className="inline-flex h-7 items-center rounded-full bg-white/10 px-2.5 text-xs text-ink-3">已取消</span>
  return (
    <div className="w-full">
      <div className="text-xs font-semibold text-[#9FB4FF]">{t.stageLabel}{t.progress !== null ? ` ${Math.round(t.progress * 100)}%` : '…'}</div>
      <div className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
        {t.progress !== null ? <motion.div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#7B6CFF] to-[#9FB4FF]" animate={{ width: `${t.progress * 100}%` }} transition={{ type: 'spring', stiffness: 120, damping: 24 }} /> : <div className="indeterminate absolute inset-0" />}
      </div>
    </div>
  )
}

function RecentTasksCard() {
  const { data, refresh } = usePoll<TaskWithMaterial[]>('/api/tasks', l => l.some(isActiveTask))
  const list = (data || []).slice(0, 3)
  const href = (t: TaskWithMaterial) => (t.material ? `/m/${t.material.id}${t.type === 'summarize' ? '/summary' : ''}` : '/tasks')
  return (
    <motion.aside initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.25, ease }} className="glass flex flex-col rounded-[30px] p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-bold text-white">最近任务</h2>
        <Link to="/tasks" className="group inline-flex items-center gap-1 text-sm text-ink-2 transition hover:text-white">查看全部 <span className="transition-transform group-hover:translate-x-0.5">→</span></Link>
      </div>
      {!data ? <div className="space-y-3">{[0, 1].map(i => <div key={i} className="h-[72px] animate-pulse rounded-2xl bg-white/[.05]" />)}</div>
        : !list.length ? (
          <div className="grid flex-1 place-items-center rounded-2xl border border-dashed border-white/12 px-6 py-10 text-center text-sm leading-relaxed text-ink-3">还没有任务<br />导入素材后，处理进度会显示在这里</div>
        ) : (
          <div className="space-y-4">
            <AnimatePresence initial={false}>
              {list.map(t => (
                <motion.div key={t.id} layout initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="flex gap-3.5">
                  <Link to={href(t)}><Thumb t={t} /></Link>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-1">
                      <Link to={href(t)} className="min-w-0 flex-1">
                        <div className="truncate text-[15px] font-semibold text-white">{t.material?.title || '素材已删除'}</div>
                        <div className="mt-0.5 truncate text-xs text-ink-3">{TASK_LABEL[t.type]} · {(t.material?.container || (t.material?.mediaKind === 'audio' ? '音频' : '视频')).toUpperCase()}</div>
                      </Link>
                      <TaskMenu t={t} onChanged={refresh} />
                    </div>
                    <div className="mt-2"><StatusLine t={t} /></div>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
    </motion.aside>
  )
}

const FEATURES: { model: ModelKey; title: string; desc: string; to: string }[] = [
  { model: 'featSummary', title: 'AI 智能总结', desc: '提取概览、关键要点与带时间戳的章节，快速掌握内容', to: '/tools/summary' },
  { model: 'featDownload', title: '高清视频下载', desc: '支持原文件或无水印导出，保留清晰度与音轨', to: '/tools/download' },
  { model: 'featConvert', title: '音视频格式转换', desc: '在 MP4 / MOV / WebM、MP3 / M4A / WAV 等格式之间转换', to: '/tools/convert' },
]

function FeatureCard({ f, i }: { f: typeof FEATURES[number]; i: number }) {
  const ix = useRef(newInteract())
  return (
    <motion.div initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.7, delay: i * 0.08, ease }}>
      <Link to={f.to} className="glass group relative flex items-center gap-4 overflow-hidden rounded-[26px] p-5 transition-[transform,box-shadow] duration-500 [transition-timing-function:var(--ease-spring)] hover:-translate-y-1 hover:shadow-[0_30px_70px_-24px_rgba(110,90,255,.7)]"
        onPointerEnter={() => (ix.current.hover = true)}
        onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); ix.current.x = ((e.clientX - r.left) / r.width) * 2 - 1; ix.current.y = ((e.clientY - r.top) / r.height) * 2 - 1 }}
        onPointerLeave={() => Object.assign(ix.current, { hover: false, x: 0, y: 0 })}>
        <span className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#8E7CFF]/0 to-[#5B8CFF]/0 transition-colors duration-500 group-hover:from-[#8E7CFF]/10 group-hover:to-[#5B8CFF]/5" />
        <ModelView kind={f.model} ix={ix} className="relative h-28 w-28 shrink-0" z={5.6} shadow={false} fit={false} />
        <div className="relative min-w-0">
          <h3 className="text-[17px] font-bold text-white">{f.title}</h3>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{f.desc}</p>
        </div>
      </Link>
    </motion.div>
  )
}

export default function Home() {
  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-10 pt-24 sm:px-6 lg:pr-8">
      <header className="pb-8 pt-6 text-center">
        <motion.h1 initial={{ opacity: 0, y: 16, filter: 'blur(8px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: 0.9, ease }}
          className="text-glow text-[34px] font-bold tracking-[0.02em] text-white sm:text-[46px] xl:text-[54px]">
          让音视频处理，<span className="grad-text">变得简单</span>
        </motion.h1>
        <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.1, ease }} className="mt-4 text-[16px] tracking-wide text-ink-2 sm:text-lg">
          一次导入，下载、总结、转换自由组合
        </motion.p>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] [&>*]:min-w-0">
        <WorkbenchCard />
        <RecentTasksCard />
      </div>

      <section className="mt-10">
        <h2 className="mb-5 text-2xl font-bold text-white">一份素材，多种操作</h2>
        <div className="grid gap-5 md:grid-cols-3">
          {FEATURES.map((f, i) => <FeatureCard key={f.title} f={f} i={i} />)}
        </div>
      </section>

      <div className="mt-10 flex justify-center">
        <span className="glass inline-flex items-center gap-2.5 rounded-full px-6 py-3 text-sm text-ink-2">
          <svg viewBox="0 0 24 24" style={{ width: 18, height: 18 }} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></svg>
          支持抖音 · YouTube · Bilibili · 音视频直链 · 本地文件
        </span>
      </div>
    </div>
  )
}
