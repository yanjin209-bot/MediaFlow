// 原始字幕面板：统计、搜索、合并成段、翻译（双语对照）、复制与导出
import { useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { useMat, latestTask } from './ctx'
import { isActiveTask } from '../../lib/api'
import { fmtMs, LANGS, toSrt, toTxt, toVtt, saveText } from '../../lib/format'
import { ErrorNote, useToast } from '../../ui/bits'
import type { Segment, Transcript } from '../../../shared/types'

const SOURCE_LABEL: Record<Transcript['source'], string> = { platform: '平台字幕', 'platform-auto': '平台自动字幕', upload: '上传字幕', asr: '语音识别' }
const MERGE_LEVELS = [0, 10, 20, 30, 60] // 秒：把同一时间窗内的字幕合并成一段

/** 粗略估算 token：中日韩字符约 0.6 个，其他按词约 1.3 个 */
function estimateTokens(text: string) {
  const cjk = (text.match(/[぀-ヿ㐀-鿿가-힯]/g) || []).length
  const words = text.replace(/[぀-ヿ㐀-鿿가-힯]/g, ' ').split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round(cjk * 0.6 + words * 1.3))
}

interface Row { start: number; end: number; ids: number[]; text: string; trans?: string }

function mergeRows(segs: Segment[], windowSec: number, trans?: Record<number, string>): Row[] {
  if (!windowSec) return segs.map(s => ({ start: s.start, end: s.end, ids: [s.i], text: s.text, trans: trans?.[s.i] }))
  const rows: Row[] = []
  for (const s of segs) {
    const last = rows[rows.length - 1]
    if (last && s.start - last.start < windowSec * 1000) {
      last.end = s.end; last.ids.push(s.i)
      last.text += (/[㐀-鿿]$/.test(last.text) ? '' : ' ') + s.text
      if (trans) last.trans = [last.trans, trans[s.i]].filter(Boolean).join(' ')
    } else rows.push({ start: s.start, end: s.end, ids: [s.i], text: s.text, trans: trans?.[s.i] })
  }
  return rows
}

function highlight(text: string, q: string) {
  if (!q) return text
  const i = text.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0) return text
  return <>{text.slice(0, i)}<mark className="rounded bg-[#C08BFF]/45 px-0.5 text-white">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>
}

export function TranscriptPanel({ tr, now, provider }: { tr: Transcript; now: number; provider?: string }) {
  const { d, seek, run } = useMat()
  const toast = useToast()
  const [q, setQ] = useState('')
  const [searching, setSearching] = useState(false)
  const [merge, setMerge] = useState(0)
  const [lang, setLang] = useState<string>('en')
  const [mode, setMode] = useState<'orig' | 'dual' | 'trans'>('orig')
  const [menu, setMenu] = useState<null | 'translate' | 'export'>(null)
  const translation = d.translations.find(x => x.transcriptId === tr.id && x.lang === lang)
  const tTask = latestTask(d.tasks, 'translate', t => (t.params as any).lang === lang && (t.params as any).transcriptId === tr.id)
  const translating = !!tTask && isActiveTask(tTask)
  const trans = mode !== 'orig' ? translation?.texts : undefined
  const rows = useMemo(() => mergeRows(tr.segments, MERGE_LEVELS[merge], trans), [tr, merge, trans])
  const shown = q ? rows.filter(r => r.text.toLowerCase().includes(q.toLowerCase()) || r.trans?.toLowerCase().includes(q.toLowerCase())) : rows
  const allText = useMemo(() => tr.segments.map(s => s.text).join(''), [tr])
  const activeIdx = rows.findLastIndex(r => r.start <= now)
  const activeRef = useRef<HTMLButtonElement>(null)
  const follow = useRef(true)
  useEffect(() => { if (follow.current && !q) activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [activeIdx, q])
  useEffect(() => { if (translation && mode === 'orig') setMode('dual') }, [translation?.id])

  const base = d.material.title.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 60)
  const bilingual = (fmt: 'srt' | 'txt') => {
    const segs = tr.segments.map(s => ({ ...s, text: translation?.texts[s.i] ? `${s.text}\n${translation.texts[s.i]}` : s.text }))
    return fmt === 'srt' ? toSrt(segs) : toTxt(segs.map(s => ({ ...s, text: s.text.replace('\n', ' / ') })))
  }
  const startTranslate = (l: string) => {
    setLang(l); setMenu(null)
    if (d.translations.some(x => x.transcriptId === tr.id && x.lang === l)) { setMode('dual'); return }
    run('translate', provider ? { transcriptId: tr.id, lang: l, provider } : { transcriptId: tr.id, lang: l })
  }
  const copyText = () => {
    const text = shown.map(r => `[${fmtMs(r.start)}] ${mode === 'trans' && r.trans ? r.trans : r.text}${mode === 'dual' && r.trans ? '\n' + r.trans : ''}`).join('\n')
    navigator.clipboard.writeText(text).then(() => toast('已复制字幕', 'ok'))
  }

  return (
    <div className="panel mt-4 overflow-hidden">
      {/* 标题栏 */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[.06] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 place-items-center rounded-md border border-[#A78BFA]/60 text-[10px] font-bold text-[#C9BCFF]">CC</span>
          <span className="font-semibold text-white">原始字幕</span>
          <span className="chip !h-5 !text-[10px]">{SOURCE_LABEL[tr.source]}</span>
        </div>
        <span className="text-xs text-ink-3">{allText.length.toLocaleString()} 字 · 约 {estimateTokens(allText).toLocaleString()} tokens</span>
        <div className="ml-auto flex items-center gap-1">
          <IconBtn title="搜索字幕" on={searching} onClick={() => { setSearching(s => !s); if (searching) setQ('') }}><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4-4" /></IconBtn>
          <div className="relative">
            <IconBtn title="翻译字幕" on={menu === 'translate' || mode !== 'orig'} onClick={() => setMenu(m => (m === 'translate' ? null : 'translate'))}><path d="M4 5h8M8 3v2M5.5 5c.8 3 3 5.5 6.5 7M11 5c-1 3-3.5 6-7 8M13 21l4.5-10L22 21M14.5 18h6" /></IconBtn>
            <Menu open={menu === 'translate'} onClose={() => setMenu(null)}>
              <div className="px-3 pb-1 pt-2 text-[11px] text-ink-3">翻译为</div>
              {LANGS.map(l => (
                <button key={l.id} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm hover:bg-white/10" onClick={() => startTranslate(l.id)}>
                  {l.label}{d.translations.some(x => x.transcriptId === tr.id && x.lang === l.id) && <span className="text-[10px] text-emerald-300">已翻译</span>}
                </button>
              ))}
            </Menu>
          </div>
          <div className="relative">
            <IconBtn title="导出字幕" on={menu === 'export'} onClick={() => setMenu(m => (m === 'export' ? null : 'export'))}><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" /></IconBtn>
            <Menu open={menu === 'export'} onClose={() => setMenu(null)}>
              {[['SRT 字幕', () => saveText(`${base}.srt`, toSrt(tr.segments), 'application/x-subrip')], ['VTT 字幕', () => saveText(`${base}.vtt`, toVtt(tr.segments), 'text/vtt')], ['TXT 文本', () => saveText(`${base}.txt`, toTxt(tr.segments))],
                ...(translation ? [['双语 SRT', () => saveText(`${base}.双语.srt`, bilingual('srt'), 'application/x-subrip')], ['双语 TXT', () => saveText(`${base}.双语.txt`, bilingual('txt'))]] : [])].map(([l, f]) => (
                <button key={l as string} className="block w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-white/10" onClick={() => { (f as () => void)(); setMenu(null) }}>{l as string}</button>
              ))}
            </Menu>
          </div>
          <IconBtn title="复制字幕" onClick={copyText}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></IconBtn>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {searching && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden px-4 pt-3">
            <input autoFocus className="field !h-9" placeholder={`在 ${tr.segments.length} 条字幕中搜索`} value={q} onChange={e => setQ(e.target.value)} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* 合并 / 显示方式 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-xs text-ink-3">
        <label className="flex items-center gap-2">
          合并
          <input type="range" min={0} max={MERGE_LEVELS.length - 1} step={1} value={merge} onChange={e => setMerge(Number(e.target.value))} className="w-24 accent-[#8E7CFF]" aria-label="合并字幕" />
          <span className="w-12 text-ink-2">{merge ? `${MERGE_LEVELS[merge]} 秒` : '不合并'}</span>
        </label>
        <span>{shown.length} 条</span>
        {translation && (
          <div className="seg ml-auto !p-0.5">
            {(['orig', 'dual', 'trans'] as const).map(m => <button key={m} data-on={mode === m} className="!h-7 !px-3 !text-xs" onClick={() => setMode(m)}>{{ orig: '原文', dual: '双语', trans: '译文' }[m]}</button>)}
          </div>
        )}
      </div>
      {translating && tTask && (
        <div className="mx-4 mb-3 rounded-xl bg-white/[.05] px-3 py-2 text-xs text-ink-2">
          正在翻译为 {LANGS.find(l => l.id === lang)?.label}{tTask.progress !== null ? ` · ${Math.round(tTask.progress * 100)}%` : '…'}
          <div className="relative mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
            {tTask.progress !== null ? <div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#7B6CFF] to-[#9FB4FF] transition-[width] duration-700" style={{ width: `${tTask.progress * 100}%` }} /> : <div className="indeterminate absolute inset-0" />}
          </div>
        </div>
      )}
      {tTask?.error && !translating && <div className="mx-4 mb-3"><ErrorNote error={tTask.error} /></div>}

      {/* 字幕列表 */}
      <div className="scroll-thin max-h-[46vh] space-y-1.5 overflow-y-auto px-3 pb-4" onWheel={() => { follow.current = false }}>
        {shown.map(r => {
          const on = rows.indexOf(r) === activeIdx
          return (
            <button key={r.ids[0]} ref={on ? activeRef : undefined} onClick={() => { follow.current = true; seek(r.start / 1000) }}
              className={`flex w-full gap-3 rounded-2xl border px-3 py-2.5 text-left text-sm transition ${on ? 'border-[#A78BFA]/60 bg-[#8E7CFF]/15' : 'border-transparent hover:bg-white/[.05]'}`}>
              <span className={`w-12 shrink-0 pt-0.5 font-mono text-xs ${on ? 'text-[#C9BCFF]' : 'text-[#9FB4FF]'}`}>{fmtMs(r.start)}</span>
              <span className="min-w-0 flex-1 leading-relaxed">
                {mode !== 'trans' && <span className="block text-ink">{highlight(r.text, q)}</span>}
                {mode !== 'orig' && r.trans && <span className={`block ${mode === 'dual' ? 'mt-0.5 text-[13px] text-ink-3' : 'text-ink'}`}>{highlight(r.trans, q)}</span>}
              </span>
            </button>
          )
        })}
        {!shown.length && <div className="py-8 text-center text-sm text-ink-3">没有匹配的字幕</div>}
      </div>
    </div>
  )
}

function IconBtn({ children, title, onClick, on }: { children: React.ReactNode; title: string; onClick: () => void; on?: boolean }) {
  return (
    <button title={title} aria-label={title} onClick={onClick} className={`grid h-8 w-8 place-items-center rounded-lg transition ${on ? 'bg-white/12 text-white' : 'text-ink-2 hover:bg-white/[.08] hover:text-white'}`}>
      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
    </button>
  )
}

export function Menu({ open, onClose, children, align = 'right' }: { open: boolean; onClose: () => void; children: React.ReactNode; align?: 'left' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const f = (e: MouseEvent) => { if (!ref.current?.parentElement?.contains(e.target as Node)) onClose() }
    addEventListener('mousedown', f); return () => removeEventListener('mousedown', f)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div ref={ref} initial={{ opacity: 0, y: -4, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.15 }}
          className={`absolute top-9 z-30 w-40 rounded-2xl border border-white/12 bg-[#221F4F]/95 p-1 shadow-2xl backdrop-blur-xl ${align === 'right' ? 'right-0' : 'left-0'}`}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
