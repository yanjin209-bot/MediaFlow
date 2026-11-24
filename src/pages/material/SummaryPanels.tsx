import { useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { Link } from 'react-router-dom'
import { useMat, latestTask } from './ctx'
import { MediaPreview, Unavailable } from './common'
import { askQuestion, isActiveTask, loadTrack, retryTask, uploadFile, useHealth } from '../../lib/api'
import { fmtMs, LANGS, toSrt, toTxt, toVtt, saveText } from '../../lib/format'
import { exportMarkdown } from '../../lib/markdown'
import { ErrorNote, Progress, StatusPill, useToast } from '../../ui/bits'
import { CrystalView } from '../../three/Views'
import { TranscriptPanel } from './TranscriptPanel'
import { MindMapView } from './MindMapView'
import { ArticleView } from './ArticleView'
import { getPrefs, setPrefs } from '../../lib/prefs'
import type { Segment, Transcript, Summary, Chapter } from '../../../shared/types'

const SOURCE_LABEL: Record<Transcript['source'], string> = { platform: '已有字幕', 'platform-auto': '平台自动字幕', upload: '上传字幕', asr: '语音转写' }

function useCurrentTime() {
  const { mediaRef } = useMat()
  const [t, setT] = useState(0)
  useEffect(() => {
    let raf = 0
    const loop = () => { const el = mediaRef.current; if (el) setT(prev => (Math.abs(prev - el.currentTime) > 0.25 ? el.currentTime : prev)); raf = requestAnimationFrame(loop) }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [mediaRef])
  return t
}

function Stamp({ ms }: { ms: number }) {
  const { seek } = useMat()
  return <button onClick={() => seek(ms / 1000)} className="rounded-md bg-dream/12 px-1.5 py-0.5 font-mono text-[11px] text-[#C9BCFF] transition hover:bg-dream/25">{fmtMs(ms)}</button>
}

function SubtitleUpload({ onDone }: { onDone?: () => void }) {
  const { d, refresh } = useMat()
  const toast = useToast()
  const ref = useRef<HTMLInputElement>(null)
  const [p, setP] = useState<number | null>(null)
  return (
    <>
      <button className="btn btn-ghost btn-sm" onClick={() => ref.current?.click()} disabled={p !== null}>{p !== null ? `上传中 ${Math.round(p * 100)}%` : '上传 SRT / VTT 字幕'}</button>
      <input ref={ref} type="file" accept=".srt,.vtt" hidden onChange={async e => {
        const f = e.target.files?.[0]; e.target.value = ''
        if (!f) return
        setP(0)
        try { const r = await uploadFile(`/api/materials/${d.material.id}/subtitles`, f, setP).promise; toast(`已读取 ${r.segments} 段字幕`, 'ok'); await refresh(); onDone?.() }
        catch (err: any) { toast(err.message, 'bad') } finally { setP(null) }
      }} />
    </>
  )
}

const STEPS = [
  { key: 'queued', label: '待处理' }, { key: 'parsing', label: '解析 / 转写' }, { key: 'summarizing', label: '总结中' }, { key: 'done', label: '已完成' },
]
function stepIndex(stage: string, status: string) {
  if (status === 'done') return 3
  if (status === 'partial') return 2
  if (stage === 'summarizing') return 2
  if (stage === 'parsing' || stage === 'transcribing' || stage === 'fetching') return 1
  return 0
}

export function SummaryPanel() {
  const { d, run, refresh } = useMat()
  const health = useHealth()
  const toast = useToast()
  const m = d.material
  const [lang, setLang] = useState(getPrefs().summaryLang)
  const [provider, setProvider] = useState('')
  const task = latestTask(d.tasks, 'summarize', t => (t.params as any).lang === lang) || latestTask(d.tasks, 'summarize')
  const summaries = d.summaries.filter(s => s.lang === lang)
  const summary: Summary | undefined = (task?.summaryId && d.summaries.find(s => s.id === task.summaryId)) || summaries[0]
  const transcript = (summary && d.transcripts.find(t => t.id === summary.transcriptId)) || (task?.transcriptId && d.transcripts.find(t => t.id === task.transcriptId)) || d.transcripts[0]
  const [tab, setTab] = useState<'summary' | 'mindmap' | 'article' | 'qa'>('summary')
  const panelRef = useRef<HTMLDivElement>(null)
  const now = useCurrentTime()
  const cap = m.capabilities.summarize
  const busy = !!task && isActiveTask(task)
  const crystalState = !task ? 'idle' : task.status === 'running' ? task.stage : task.status

  const start = async () => {
    setPrefs({ summaryLang: lang })
    const t = await run('summarize', provider ? { lang, provider } : { lang })
    if (t) setTab('summary')
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      {/* 左：播放器 + 章节时间轴 */}
      <div className="lg:sticky lg:top-24 lg:self-start">
        <MediaPreview tall />
        {summary && summary.chapters.length > 0 && <ChapterBar chapters={summary.chapters} now={now * 1000} total={(m.durationSec || 0) * 1000} />}
        {transcript ? <TranscriptPanel tr={transcript} now={now * 1000} provider={provider || undefined} /> : (
          <div className="panel mt-4 space-y-3 p-5 text-sm text-ink-3"><p>还没有字幕原文。生成总结时会先读取可用字幕，没有字幕时进行语音识别；也可以直接上传字幕。</p><SubtitleUpload /></div>
        )}
      </div>

      {/* 右：AI 分析面板 */}
      <div ref={panelRef} className="panel overflow-hidden">
        <div className="relative flex items-center gap-4 border-b border-ink/5 bg-gradient-to-br from-glacier/15 via-white/40 to-sakura/15 p-5">
          <CrystalView state={crystalState} className="h-24 w-24 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><h3 className="text-lg font-semibold">AI 视频总结</h3>{task && <StatusPill task={task} />}</div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select className="field !h-9 !w-auto !rounded-full !text-[13px]" value={lang} onChange={e => setLang(e.target.value)} aria-label="摘要输出语言">
                {LANGS.map(l => <option key={l.id} value={l.id}>输出：{l.label}</option>)}
              </select>
              {health && health.llmProviders.length > 1 && (
                <select className="field !h-9 !w-auto !max-w-[220px] !rounded-full !text-[13px]" value={provider} onChange={e => setProvider(e.target.value)} aria-label="生成模型">
                  <option value="">模型：默认</option>
                  {health.llmProviders.map(p => <option key={p.id} value={p.id}>{p.label} · {p.model}</option>)}
                </select>
              )}
              <button className="btn btn-primary btn-sm" disabled={!cap.ok || busy} onClick={start}>{busy ? '处理中…' : summary ? '重新生成' : '生成总结'}</button>
              {summary && <button className="btn btn-ghost btn-sm" onClick={async () => {
                const parts = [`# ${m.title}`, `## 概览\n\n${summary.overview}`]
                if (summary.keyPoints.length) parts.push(`## 关键要点\n\n${summary.keyPoints.map(point => `- ${point.text}`).join('\n')}`)
                if (summary.chapters.length) {
                  parts.push('## 章节', ...summary.chapters.map(chapter => `### ${fmtMs(chapter.start)} ${chapter.title}\n\n${chapter.body}`))
                }
                if (summary.coverageNote) parts.push(`> ${summary.coverageNote}`)
                try { toast(await exportMarkdown(`${m.title} - 总结`, parts.join('\n\n') + '\n'), 'ok') }
                catch (error) { toast((error as Error).message, 'bad') }
              }}>导出 Markdown</button>}
            </div>
            <div className="mt-1.5 text-[11px] text-ink-3">原文语言自动识别 · 生成模型：{health?.llmReady ? (provider ? health.llmProviders.find(p => p.id === provider)?.label + ' · ' + health.llmProviders.find(p => p.id === provider)?.model : health.llmLabel) : <Link to="/settings" className="text-[#C9BCFF] underline">未配置，去设置</Link>} · 首版未开通计量额度</div>
          </div>
        </div>

        {/* 阶段 */}
        {task && (busy || task.status === 'partial' || task.status === 'failed') && (
          <div className="border-b border-ink/5 px-5 py-4">
            <div className="flex items-center gap-1.5">
              {STEPS.map((s, i) => {
                const k = stepIndex(task.stage, task.status)
                return (
                  <div key={s.key} className="flex flex-1 items-center gap-1.5">
                    <div className={`h-1.5 flex-1 rounded-full transition-colors duration-700 ${i < k ? 'bg-dream' : i === k ? (task.status === 'failed' ? 'bg-bad' : task.status === 'partial' ? 'bg-warn' : 'bg-dream/50') : 'bg-ink/8'}`} />
                  </div>
                )
              })}
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-ink-3">{STEPS.map(s => <span key={s.key}>{s.label}</span>)}</div>
            {task.message && busy && <div className="mt-2 text-xs text-ink-2">{task.message}</div>}
            {busy && <Progress value={task.progress} status={task.status} className="mt-3" />}
            {task.error && (
              <div className="mt-3 space-y-2">
                <ErrorNote error={task.error} onRetry={task.status === 'partial' ? async () => { await retryTask(task.id); toast('仅重试摘要阶段', 'ok'); refresh() } : undefined} />
                {(task.error.code === 'ASR_NOT_CONFIGURED' || task.error.code === 'ASR_NOT_INSTALLED') && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to="/settings" className="btn btn-primary btn-sm">开启语音识别</Link>
                    <SubtitleUpload onDone={async () => { await retryTask(task.id); refresh() }} />
                    <span className="text-xs text-ink-3">配置后点「重新生成」；上传字幕会自动重试</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {!cap.ok ? <div className="p-5"><Unavailable reason={cap.reason} /></div> : (
          <>
            <div className="scroll-thin flex gap-1 overflow-x-auto px-5 pt-4">
              {([['summary', '总结'], ['mindmap', '思维导图'], ['article', '视频转图文'], ['qa', 'AI 问答']] as const).map(([k, l]) => (
                <button key={k} onClick={() => setTab(k)} className={`relative shrink-0 rounded-full px-3.5 py-1.5 text-sm transition ${tab === k ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
                  {tab === k && <motion.span layoutId="sum-tab" className="absolute inset-0 rounded-full bg-ink/6" transition={{ type: 'spring', stiffness: 400, damping: 30 }} />}
                  <span className="relative">{l}</span>
                </button>
              ))}
            </div>
            <div className="scroll-thin max-h-[78vh] overflow-y-auto p-5">
              <AnimatePresence mode="wait">
                <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }}>
                  {tab === 'summary' && <><SummaryView s={summary} tr={transcript} busy={busy} />{summary && summary.chapters.length > 0 && <div className="mt-6"><div className="label mb-2">章节</div><ChapterList s={summary} now={now * 1000} /></div>}</>}
                  {tab === 'mindmap' && <MindMapView lang={lang} provider={provider || undefined} />}
                  {tab === 'article' && <ArticleView lang={lang} provider={provider || undefined} />}
                  {tab === 'qa' && <QAView tr={transcript} provider={provider} />}
                </motion.div>
              </AnimatePresence>
            </div>
          </>
        )}
      </div>
      {cap.ok && tab !== 'qa' && (
        <motion.button initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} whileHover={{ y: -3 }} whileTap={{ scale: 0.95 }}
          onClick={() => { setTab('qa'); panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}
          className="glass fixed bottom-6 right-6 z-40 flex flex-col items-center gap-1 rounded-2xl px-3.5 py-3 text-xs font-semibold text-white shadow-[0_20px_50px_-15px_rgba(120,100,255,.8)]" aria-label="打开 AI 问答">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z" /><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" /></svg>
          AI Chat
        </motion.button>
      )}
    </div>
  )
}

function ChapterBar({ chapters, now, total }: { chapters: Chapter[]; now: number; total: number }) {
  const { seek } = useMat()
  const end = total || chapters[chapters.length - 1]?.end || 1
  return (
    <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
      {chapters.map((c, i) => {
        const on = now >= c.start && now < c.end
        return (
          <button key={i} title={`${fmtMs(c.start)} ${c.title}`} onClick={() => seek(c.start / 1000)}
            style={{ flexGrow: Math.max(1, c.end - c.start) / end * 100 }}
            className={`h-full basis-0 transition-colors duration-500 ${on ? 'bg-gradient-to-r from-dream to-sakura' : i % 2 ? 'bg-dream/25 hover:bg-dream/45' : 'bg-glacier/40 hover:bg-glacier/70'}`} />
        )
      })}
    </div>
  )
}

function SummaryView({ s, tr, busy }: { s?: Summary; tr?: Transcript; busy: boolean }) {
  const byId = useMemo(() => new Map((tr?.segments || []).map(x => [x.i, x])), [tr])
  if (!s) return <div className="py-8 text-center text-sm text-ink-3">{busy ? 'AI 正在阅读原文，摘要会在完成后分段展开…' : tr ? '原文已就绪，点击「生成总结」。' : '点击「生成总结」开始。'}</div>
  return (
    <div className="space-y-6">
      <motion.section initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
        <div className="label mb-2">概览</div>
        <p className="text-[15px] leading-relaxed text-ink">{s.overview}</p>
      </motion.section>
      <section>
        <div className="label mb-2">要点</div>
        <ul className="space-y-2.5">
          {s.keyPoints.map((k, i) => (
            <motion.li key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.05 * i }} className="flex gap-3 text-sm leading-relaxed">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gradient-to-br from-dream to-sakura" />
              <span className="flex-1">{k.text} <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">{k.segIds.slice(0, 3).map(id => byId.get(id) && <Stamp key={id} ms={byId.get(id)!.start} />)}</span></span>
            </motion.li>
          ))}
        </ul>
      </section>
      {s.coverageNote && <div className="rounded-2xl bg-warn/10 px-4 py-3 text-xs text-amber-200">覆盖提示：{s.coverageNote}</div>}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard.writeText(`${s.overview}\n\n${s.keyPoints.map(k => '· ' + k.text).join('\n')}\n\n${s.chapters.map(c => `[${fmtMs(c.start)}] ${c.title}\n${c.body}`).join('\n\n')}`)}>复制全文</button>
        <span className="self-center text-[11px] text-ink-3">{s.model} · {new Date(s.createdAt).toLocaleString('zh-CN')}</span>
      </div>
    </div>
  )
}

function ChapterList({ s, now }: { s?: Summary; now: number }) {
  const { seek } = useMat()
  if (!s?.chapters.length) return <div className="py-8 text-center text-sm text-ink-3">生成总结后显示带时间戳的章节。</div>
  return (
    <ol className="relative space-y-1 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-px before:bg-ink/10">
      {s.chapters.map((c, i) => {
        const on = now >= c.start && now < c.end
        return (
          <motion.li key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
            <button onClick={() => seek(c.start / 1000)} className={`relative w-full rounded-2xl py-3 pl-7 pr-3 text-left transition ${on ? 'bg-dream/10' : 'hover:bg-ink/3'}`}>
              <span className={`absolute left-0 top-4.5 h-[15px] w-[15px] rounded-full border-2 ${on ? 'border-dream bg-dream' : 'border-ink/15 bg-white/10'}`} style={{ top: 17 }} />
              <div className="flex items-baseline gap-2"><span className="font-mono text-xs text-[#C9BCFF]">{fmtMs(c.start)}</span><span className="font-medium">{c.title}</span></div>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{c.body}</p>
            </button>
          </motion.li>
        )
      })}
    </ol>
  )
}

export function TranscriptView({ tr, now, tall = false }: { tr: Transcript; now?: number; tall?: boolean }) {
  const { seek } = useMat()
  const [q, setQ] = useState('')
  const list = q ? tr.segments.filter(s => s.text.toLowerCase().includes(q.toLowerCase())) : tr.segments
  const activeRef = useRef<HTMLButtonElement>(null)
  const follow = useRef(true)
  const active = now !== undefined ? tr.segments.findLast?.((s: Segment) => s.start <= now) : undefined
  useEffect(() => { if (follow.current && !q) activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [active?.i, q])
  return (
    <div>
      <div className="mb-3 flex gap-2">
        <input className="field !h-9" placeholder={`搜索 ${tr.segments.length} 段原文`} value={q} onChange={e => setQ(e.target.value)} />
        <button className="btn btn-ghost btn-sm shrink-0" onClick={() => navigator.clipboard.writeText(toTxt(tr.segments))}>复制</button>
      </div>
      {q && <div className="mb-2 text-xs text-ink-3">找到 {list.length} 段</div>}
      <div className={`space-y-0.5 ${tall ? 'scroll-thin max-h-[60vh] overflow-y-auto pr-1' : ''}`} onWheel={() => { follow.current = false }}>
        {list.map(s => {
          const on = active?.i === s.i
          return (
            <button key={s.i} ref={on ? activeRef : undefined} onClick={() => { follow.current = true; seek(s.start / 1000) }}
              className={`flex w-full gap-3 rounded-xl px-2.5 py-1.5 text-left text-sm transition ${on ? 'bg-dream/12' : 'hover:bg-ink/3'}`}>
              <span className="w-12 shrink-0 pt-0.5 font-mono text-[11px] text-ink-3">{fmtMs(s.start)}</span>
              <span className="leading-relaxed">{q ? highlight(s.text, q) : s.text}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
function highlight(text: string, q: string) {
  const i = text.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0) return text
  return <>{text.slice(0, i)}<mark className="rounded bg-sakura/40 px-0.5">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>
}

function QAView({ tr, provider }: { tr?: Transcript; provider?: string }) {
  const { d, refresh } = useMat()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<any>(null)
  const items = d.qa.filter(x => !tr || x.transcriptId === tr.id)
  const byId = useMemo(() => new Map((tr?.segments || []).map(x => [x.i, x])), [tr])
  if (!tr) return <div className="py-8 text-center text-sm text-ink-3">需要先有字幕原文（生成总结或上传字幕），问答会依据该素材回答并附引用。</div>
  const askIt = async () => {
    if (!q.trim()) return
    setBusy(true); setErr(null)
    try { await askQuestion(d.material.id, q.trim(), tr.id, provider || undefined); setQ(''); await refresh() } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-4">
      {items.map(x => (
        <motion.div key={x.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="space-y-2">
          <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-[#7B6CFF] px-3.5 py-2 text-sm text-white">{x.question}</div>
          <div className={`max-w-[92%] rounded-2xl rounded-bl-md px-3.5 py-2.5 text-sm leading-relaxed ${x.insufficient ? 'bg-warn/10' : 'bg-white/10 ring-1 ring-ink/5'}`}>
            {x.answer}
            {x.segIds.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{x.segIds.slice(0, 5).map(id => byId.get(id) && <Stamp key={id} ms={byId.get(id)!.start} />)}</div>}
          </div>
        </motion.div>
      ))}
      <ErrorNote error={err} />
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); askIt() }}>
        <input className="field" placeholder="关于这段内容，想问什么？" value={q} onChange={e => setQ(e.target.value)} />
        <button className="btn btn-primary shrink-0" disabled={busy || !q.trim()}>{busy ? '思考中…' : '提问'}</button>
      </form>
    </div>
  )
}

// ---------- 字幕生成 ----------
export function SubtitlePanel() {
  const { d, refresh } = useMat()
  const toast = useToast()
  const health = useHealth()
  const m = d.material
  const [trId, setTrId] = useState<string | null>(d.transcripts[0]?.id || null)
  const [loading, setLoading] = useState<string | null>(null)
  const tr = d.transcripts.find(t => t.id === trId) || d.transcripts[0]
  const now = useCurrentTime()
  const load = async (trackId: string) => {
    setLoading(trackId)
    try { const t = await loadTrack(m.id, trackId); await refresh(); setTrId(t.id) } catch (e: any) { toast(e.message, 'bad') } finally { setLoading(null) }
  }
  const base = m.title.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 60)
  const asrTask = latestTask(d.tasks, 'transcribe')
  const asrBusy = !!asrTask && isActiveTask(asrTask)
  const hasAsr = m.subtitles.some(s => s.source === 'asr')
  const { run } = useMat()
  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
      <div className="lg:sticky lg:top-24 lg:self-start"><MediaPreview tall /></div>
      <div className="panel p-5">
        <h3 className="text-lg font-semibold">字幕</h3>
        <p className="mt-1 text-sm text-ink-3">读取平台字幕、上传字幕文件，或用语音识别从音轨生成字幕；可搜索、定位并导出。</p>
        {m.hasAudio && (
          <div className="mt-4 rounded-2xl border border-white/10 bg-gradient-to-r from-[#5B8CFF]/10 to-[#8E7CFF]/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">语音识别生成字幕</div>
                <div className="mt-0.5 text-xs text-ink-3">{health?.asr ? `使用 ${health.asrLabel}，适用于没有字幕或字幕烧录在画面中的视频` : '尚未配置语音识别'}</div>
              </div>
              {health?.asr
                ? <button className="btn btn-primary btn-sm" disabled={asrBusy} onClick={() => run('transcribe', hasAsr ? { force: true } : {})}>{asrBusy ? '识别中…' : hasAsr ? '重新识别' : '开始识别'}</button>
                : <Link to="/settings" className="btn btn-ghost btn-sm">前往设置</Link>}
            </div>
            {asrTask && (asrBusy || asrTask.error) && (
              <div className="mt-3">
                {asrBusy && <><div className="mb-1.5 text-xs text-ink-2">{asrTask.message || asrTask.stageLabel}{asrTask.progress !== null ? ` · ${Math.round(asrTask.progress * 100)}%` : ''}</div><Progress value={asrTask.progress} status={asrTask.status} /></>}
                {asrTask.error && <ErrorNote error={asrTask.error} />}
              </div>
            )}
          </div>
        )}
        <div className="mt-4 space-y-2">
          {m.subtitles.map(s => {
            const t = d.transcripts.find(x => (x as any).trackId === s.id)
            return (
              <div key={s.id} className={`flex items-center gap-3 rounded-2xl px-3.5 py-2.5 ring-1 ${t && tr?.id === t.id ? 'bg-white/10 ring-dream/40' : 'bg-white/[.06] ring-ink/6'}`}>
                <span className="chip !h-6">{s.source === 'upload' ? '上传' : s.source === 'platform' ? '平台' : s.source === 'asr' ? '识别' : '自动'}</span>
                <span className="flex-1 truncate text-sm">{s.label}</span>
                {t ? <button className="btn btn-ghost btn-sm" onClick={() => setTrId(t.id)}>查看</button>
                  : <button className="btn btn-primary btn-sm" disabled={loading === s.id} onClick={() => load(s.id)}>{loading === s.id ? '读取中…' : '读取'}</button>}
              </div>
            )
          })}
          {!m.subtitles.length && <div className="rounded-2xl bg-ink/4 px-4 py-3 text-sm text-ink-2">该素材没有平台字幕。</div>}
          <SubtitleUpload />
        </div>
        {tr && (
          <div className="mt-6">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="label mr-auto">原文 · {SOURCE_LABEL[tr.source]} · {tr.segments.length} 段</span>
              <button className="btn btn-ghost btn-sm" onClick={() => saveText(`${base}.srt`, toSrt(tr.segments), 'application/x-subrip')}>导出 SRT</button>
              <button className="btn btn-ghost btn-sm" onClick={() => saveText(`${base}.vtt`, toVtt(tr.segments), 'text/vtt')}>VTT</button>
              <button className="btn btn-ghost btn-sm" onClick={() => saveText(`${base}.txt`, toTxt(tr.segments))}>TXT</button>
            </div>
            <TranscriptView tr={tr} now={now * 1000} tall />
          </div>
        )}
      </div>
    </div>
  )
}

