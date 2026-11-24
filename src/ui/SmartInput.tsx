import { useRef, useState, type DragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'motion/react'
import { resolveInput, uploadFile, useHealth, ApiError } from '../lib/api'
import { fmtBytes } from '../lib/format'
import { ErrorNote, spring } from './bits'
import { TOOLS, type ToolRoute } from './tools'

const DRAFT_KEY = 'mediaflow.draft'
export const ACCEPT_FILES = '.mp4,.mov,.webm,.mp3,.wav,.m4a,.flac'

/** 导入素材：粘贴链接或上传文件，完成后跳转到素材页的对应工具 */
export function useIngest(initialTool?: ToolRoute) {
  const nav = useNavigate()
  const health = useHealth()
  const [text, setText] = useState(() => { try { return sessionStorage.getItem(DRAFT_KEY) || '' } catch { return '' } })
  const [tool, setTool] = useState<ToolRoute | undefined>(initialTool)
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [upload, setUpload] = useState<{ name: string; size: number; p: number; abort: () => void } | null>(null)
  const [done, setDone] = useState(false)
  const [err, setErr] = useState<ApiError | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const go = (id: string, isAudio: boolean) => {
    const t = tool || (isAudio ? 'music' : undefined)
    const sub = t === 'music' ? 'download' : t
    nav(`/m/${id}${sub ? '/' + sub : ''}`)
  }
  const saveDraft = (v: string) => { setText(v); try { sessionStorage.setItem(DRAFT_KEY, v) } catch { /* ignore */ } }

  async function submitText() {
    if (!text.trim() || busy) return
    setBusy(true); setErr(null)
    try {
      const d = await resolveInput(text.trim())
      try { sessionStorage.removeItem(DRAFT_KEY) } catch { /* ignore */ }
      go(d.material.id, d.material.mediaKind === 'audio')
    } catch (e) { setErr(e as ApiError) } // 保留输入（AC-03）
    finally { setBusy(false) }
  }

  async function submitFile(f: File) {
    setErr(null); setDone(false)
    const max = (health?.maxUploadMB || 2048) * 1048576
    if (f.size > max) { setErr(new ApiError('TOO_LARGE', `文件 ${fmtBytes(f.size)} 超过 ${health?.maxUploadMB} MB 上限`)); return }
    const ext = f.name.split('.').pop()?.toLowerCase() || ''
    if (!ACCEPT_FILES.includes('.' + ext)) { setErr(new ApiError('UNSUPPORTED', `不支持 .${ext} 文件`, '支持 MP4、MOV、WebM、MP3、WAV、M4A、FLAC')); return }
    const u = uploadFile('/api/materials/upload', f, p => setUpload(x => (x ? { ...x, p } : x)))
    setUpload({ name: f.name, size: f.size, p: 0, abort: u.abort })
    try {
      const d = await u.promise
      setDone(true)
      setTimeout(() => go(d.material.id, d.material.mediaKind === 'audio'), 650)
    } catch (e) { setErr(e as ApiError); setUpload(null) }
  }
  const cancelUpload = () => { upload?.abort(); setUpload(null) }

  const dropProps = {
    onDragOver: (e: DragEvent) => { e.preventDefault(); setDrag(true) },
    onDragLeave: (e: DragEvent) => { if (!(e.currentTarget as Node).contains(e.relatedTarget as Node)) setDrag(false) },
    onDrop: (e: DragEvent) => {
      e.preventDefault(); setDrag(false)
      const f = e.dataTransfer.files?.[0]
      if (f) submitFile(f)
      else { const t = e.dataTransfer.getData('text'); if (t) saveDraft(t) }
    },
  }
  return { health, text, saveDraft, tool, setTool, busy, drag, upload, done, err, fileRef, submitText, submitFile, cancelUpload, dropProps }
}

/** 上传进度条（真实字节数驱动）+ 完成动效 */
export function UploadProgress({ upload, done, onCancel }: { upload: { name: string; size: number; p: number }; done: boolean; onCancel: () => void }) {
  return (
    <div className="relative flex items-center gap-4 px-4 py-3">
      <motion.div animate={done ? { scale: [1, 1.15, 1] } : {}} transition={spring} className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${done ? 'bg-ok text-white' : 'bg-dream/20 text-[#C9BCFF]'}`}>
        {done ? <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.5"><motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.45 }} /></svg>
          : <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 16V4m0 0L7 9m5-5 5 5M5 20h14" strokeLinecap="round" /></svg>}
      </motion.div>
      <div className="min-w-0 flex-1 text-left">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="truncate font-medium">{upload.name}</span>
          <span className="shrink-0 tabular-nums text-ink-3">{done ? '上传完成，正在核验' : `${Math.round(upload.p * 100)}% · ${fmtBytes(upload.size * upload.p)} / ${fmtBytes(upload.size)}`}</span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
          <motion.div className="h-full rounded-full bg-gradient-to-r from-[#5B8CFF] via-[#8E7CFF] to-[#C08BFF]" animate={{ width: `${upload.p * 100}%` }} transition={{ type: 'spring', stiffness: 140, damping: 26 }} />
        </div>
      </div>
      {!done && <button className="btn btn-ghost btn-sm" onClick={onCancel}>取消</button>}
    </div>
  )
}

export function SmartInput({ defaultTool, compact = false }: { defaultTool?: ToolRoute; compact?: boolean }) {
  const { text, saveDraft, tool, setTool, busy, drag, upload, done, err, fileRef, submitText, submitFile, cancelUpload, dropProps } = useIngest(defaultTool)
  return (
    <div {...dropProps} className="relative">
      <motion.div
        animate={{ boxShadow: drag ? '0 0 0 3px rgba(167,139,250,.6), 0 30px 70px -20px rgba(120,100,255,.6)' : '0 0 0 0 rgba(0,0,0,0), 0 24px 60px -24px rgba(0,0,0,.6)' }}
        className={`glass relative overflow-hidden rounded-full ${compact ? 'p-1.5' : 'p-2'}`}
      >
        <AnimatePresence>{drag && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#5B8CFF]/20 via-[#8E7CFF]/20 to-[#C08BFF]/20" />}</AnimatePresence>
        {upload ? <UploadProgress upload={upload} done={done} onCancel={cancelUpload} /> : (
          <form className="relative flex items-center gap-2 pl-4" onSubmit={e => { e.preventDefault(); submitText() }}>
            <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-ink-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></svg>
            <input value={text} onChange={e => saveDraft(e.target.value)}
              onPaste={e => { const f = e.clipboardData.files?.[0]; if (f) { e.preventDefault(); submitFile(f) } }}
              placeholder="粘贴视频 / 音乐链接，或拖入本地文件…" aria-label="链接或分享文案"
              className="h-12 min-w-0 flex-1 bg-transparent px-1 text-[15px] text-ink outline-none placeholder:text-ink-3" />
            <button type="button" onClick={() => fileRef.current?.click()} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 text-ink-2 transition hover:bg-white/[.16] hover:text-white active:scale-95" title="上传本地文件" aria-label="上传本地文件">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V4m0 0-4 4m4-4 4 4" /><path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" /></svg>
            </button>
            <button type="submit" disabled={!text.trim() || busy} className="btn btn-primary h-12 shrink-0 px-5 text-[15px] sm:px-6">
              {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <>开始解析 <span aria-hidden>→</span></>}
            </button>
          </form>
        )}
        <input ref={fileRef} type="file" accept={ACCEPT_FILES} hidden onChange={e => { const f = e.target.files?.[0]; if (f) submitFile(f); e.target.value = '' }} />
      </motion.div>
      {!compact && (
        <div className="mt-3 flex flex-wrap items-center gap-2 px-2">
          <span className="text-xs text-ink-3">处理方式</span>
          {TOOLS.map(t => (
            <button key={t.route} type="button" onClick={() => setTool(x => (x === t.route ? undefined : t.route))}
              className={`h-7 rounded-full px-3 text-xs transition-all duration-300 ${tool === t.route ? 'bg-[#7B6CFF] text-white shadow-md' : 'bg-white/[.07] text-ink-2 hover:bg-white/[.12]'}`}>
              {t.title}
            </button>
          ))}
        </div>
      )}
      <AnimatePresence>{err && <div className="mt-3"><ErrorNote error={err} /></div>}</AnimatePresence>
    </div>
  )
}
