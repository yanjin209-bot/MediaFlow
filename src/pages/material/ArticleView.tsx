// 视频转图文：AI 生成文章（多种风格、自动配视频截图），富文本编辑、自动保存、复制 / 导出
import { useEffect, useRef, useState } from 'react'
import { useMat, latestTask } from './ctx'
import { Menu } from './TranscriptPanel'
import { isActiveTask, saveArticle } from '../../lib/api'
import { fmtTime, saveText } from '../../lib/format'
import { sanitize, htmlToMarkdown, plainText, exportMarkdown } from '../../lib/markdown'
import { ErrorNote, Progress, useToast } from '../../ui/bits'
import type { ArticleStyle } from '../../../shared/types'

const STYLES: { id: ArticleStyle; label: string }[] = [
  { id: 'article', label: '图文文章' }, { id: 'blog', label: '博客随笔' }, { id: 'notes', label: '学习笔记' }, { id: 'xhs', label: '小红书' },
]

/** 导出前把本站截图转成内嵌图片，离线打开也能看到 */
async function inlineImages(html: string) {
  const d = document.createElement('div'); d.innerHTML = html
  await Promise.all([...d.querySelectorAll('img')].map(async img => {
    const src = img.getAttribute('src') || ''
    if (!src.startsWith('/api/')) return
    try {
      const b = await fetch(src).then(r => (r.ok ? r.blob() : Promise.reject()))
      img.setAttribute('src', await new Promise<string>(res => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(b) }))
    } catch { /* 帧不可用时保留原链接 */ }
  }))
  return d.innerHTML
}

const docShell = (title: string, body: string) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title>
<style>body{font-family:"PingFang SC","Microsoft YaHei",sans-serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.85;color:#222}h1{font-size:28px}h2{margin-top:32px}figure{margin:20px 0}img{max-width:100%;border-radius:10px}figcaption{color:#888;font-size:13px;text-align:center}blockquote{border-left:4px solid #a78bfa;margin:0;padding:4px 16px;color:#555}</style></head><body><h1>${title.replace(/</g, '&lt;')}</h1>${body}</body></html>`

export function ArticleView({ lang, provider }: { lang: string; provider?: string }) {
  const { d, run, mediaRef, refresh } = useMat()
  const toast = useToast()
  const m = d.material
  const task = latestTask(d.tasks, 'article')
  const busy = !!task && isActiveTask(task)
  const [verId, setVerId] = useState<string | null>(null)
  const article = (verId && d.articles.find(a => a.id === verId)) || (task?.resultId && d.articles.find(a => a.id === task.resultId)) || d.articles[0]
  const [style, setStyle] = useState<ArticleStyle>(article?.style || 'article')
  const [shots, setShots] = useState(m.hasVideo)
  const [title, setTitle] = useState(article?.title || '')
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [chars, setChars] = useState(0)
  const [menu, setMenu] = useState(false)
  const ed = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const loadedId = useRef<string | null>(null)
  const hasLocal = !!m.localFileId && m.hasVideo
  const hasTranscript = d.transcripts.length > 0

  // 切换版本时把内容放进编辑器（之后由编辑器自己维护，避免轮询覆盖正在输入的内容）
  useEffect(() => {
    if (!article || !ed.current || loadedId.current === article.id) return
    loadedId.current = article.id
    ed.current.innerHTML = sanitize(article.html)
    setTitle(article.title); setStyle(article.style); setChars(plainText(article.html).replace(/\s/g, '').length)
  }, [article?.id])

  const scheduleSave = (patch?: { title?: string }) => {
    if (!article) return
    setSaving('saving')
    clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      try { await saveArticle(article.id, { html: sanitize(ed.current?.innerHTML || ''), ...(patch || { title }) }); setSaving('saved') } catch (e: any) { toast(e.message, 'bad'); setSaving('idle') }
    }, 900)
  }
  const onInput = () => { setChars((ed.current?.innerText || '').replace(/\s/g, '').length); scheduleSave() }
  const exec = (cmd: string, val?: string) => { ed.current?.focus(); document.execCommand(cmd, false, val); onInput() }

  const insertShot = () => {
    const v = mediaRef.current
    if (!hasLocal || !v) { toast('需要先获取源文件，才能截取视频画面', 'info'); return }
    const t = Math.max(0, v.currentTime)
    exec('insertHTML', `<figure><img src="/api/materials/${m.id}/frame?t=${t.toFixed(1)}" alt="视频截图 ${fmtTime(t)}"><figcaption>${fmtTime(t)} · 视频截图</figcaption></figure><p><br></p>`)
    toast(`已插入 ${fmtTime(t)} 的画面`, 'ok')
  }
  const generate = (s = style) => run('article', { lang, style: s, withShots: shots, ...(provider ? { provider } : {}) }).then(t => { if (t) { loadedId.current = null; setVerId(null) } })

  const html = () => sanitize(ed.current?.innerHTML || '')
  const base = (title || m.title).replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 60)
  const doExport = async (kind: 'md' | 'html' | 'doc') => {
    setMenu(false)
    if (kind === 'md') {
      const heading = title.trim() || m.title
      try { toast(await exportMarkdown(heading, `# ${heading}\n\n${htmlToMarkdown(html())}`), 'ok') }
      catch (error) { toast((error as Error).message, 'bad') }
      return
    }
    const body = await inlineImages(html())
    if (kind === 'html') saveText(`${base}.html`, docShell(title, body), 'text/html')
    else saveText(`${base}.doc`, docShell(title, body), 'application/msword')
  }
  const copy = async () => {
    const h = html()
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([`<h1>${title}</h1>${h}`], { type: 'text/html' }), 'text/plain': new Blob([`${title}\n\n${plainText(h)}`], { type: 'text/plain' }) })])
    } catch { await navigator.clipboard.writeText(`${title}\n\n${plainText(h)}`) }
    toast('已复制（保留格式）', 'ok')
  }

  if (!article) {
    return (
      <div className="py-6">
        <div className="mb-4 text-center text-sm text-ink-2">把视频内容改写成可编辑的图文，自动配上对应画面</div>
        <div className="mx-auto max-w-md space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {STYLES.map(s => <button key={s.id} onClick={() => setStyle(s.id)} className={`h-10 rounded-xl border text-sm transition ${style === s.id ? 'border-[#A78BFA]/70 bg-[#8E7CFF]/20 text-white' : 'border-white/10 text-ink-2 hover:bg-white/[.06]'}`}>{s.label}</button>)}
          </div>
          {m.hasVideo && <label className="flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" className="h-4 w-4 accent-[#8E7CFF]" checked={shots} onChange={e => setShots(e.target.checked)} />自动插入视频截图{!m.localFileId && <span className="text-xs text-ink-3">（会先获取源文件）</span>}</label>}
          {busy ? <div><div className="mb-2 text-xs text-ink-3">{task?.message || task?.stageLabel}</div><Progress value={task!.progress} status={task!.status} /></div>
            : <button className="btn btn-primary w-full" disabled={!hasTranscript} onClick={() => generate()}>生成图文</button>}
          {!hasTranscript && <div className="text-center text-xs text-ink-3">需要先有字幕原文（生成总结或语音识别）</div>}
          {task?.error && !busy && <ErrorNote error={task.error} />}
        </div>
      </div>
    )
  }

  const Tool = ({ cmd, val, title: t, children }: { cmd: string; val?: string; title: string; children: React.ReactNode }) => (
    <button type="button" title={t} aria-label={t} onMouseDown={e => e.preventDefault()} onClick={() => exec(cmd, val)} className="grid h-8 min-w-8 place-items-center rounded-lg px-1.5 text-ink-2 transition hover:bg-white/10 hover:text-white">{children}</button>
  )
  const I = ({ d: p }: { d: string }) => <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={p} /></svg>

  return (
    <div>
      {/* 操作栏 */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="field !h-8 !w-auto !rounded-full !py-0 !text-[13px]" value={style} onChange={e => setStyle(e.target.value as ArticleStyle)} aria-label="文章风格">
          {STYLES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => generate(style)}>{busy ? '撰写中…' : '重写'}</button>
        <button className="btn btn-ghost btn-sm" onClick={insertShot} title="把当前播放位置的画面插入光标处">视频截图</button>
        <button className="btn btn-ghost btn-sm" onClick={copy}>复制</button>
        <div className="relative">
          <button className="btn btn-ghost btn-sm" onClick={() => setMenu(v => !v)}>导出 ▾</button>
          <Menu open={menu} onClose={() => setMenu(false)}>
            <button className="block w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-white/10" onClick={() => doExport('md')}>Markdown</button>
            <button className="block w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-white/10" onClick={() => doExport('html')}>网页 HTML</button>
            <button className="block w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-white/10" onClick={() => doExport('doc')}>Word 文档</button>
          </Menu>
        </div>
        {d.articles.length > 1 && (
          <select className="field !ml-auto !h-8 !w-auto !rounded-full !py-0 !text-[12px]" value={article.id} onChange={e => { loadedId.current = null; setVerId(e.target.value) }} aria-label="历史版本">
            {d.articles.map((a, k) => <option key={a.id} value={a.id}>版本 {d.articles.length - k} · {STYLES.find(s => s.id === a.style)?.label}</option>)}
          </select>
        )}
      </div>
      {busy && <div className="mb-3"><div className="mb-1.5 text-xs text-ink-3">{task?.message}</div><Progress value={task!.progress} status={task!.status} /></div>}
      {task?.error && !busy && <div className="mb-3"><ErrorNote error={task.error} /></div>}

      {/* 编辑工具栏 */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-0.5 rounded-t-2xl border border-b-0 border-white/10 bg-[#1C1B48]/90 px-2 py-1.5 backdrop-blur">
        <Tool cmd="undo" title="撤销"><I d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" /></Tool>
        <Tool cmd="redo" title="重做"><I d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" /></Tool>
        <span className="mx-1 h-5 w-px bg-white/10" />
        <Tool cmd="formatBlock" val="H2" title="标题"><span className="text-xs font-bold">H2</span></Tool>
        <Tool cmd="formatBlock" val="H3" title="小标题"><span className="text-xs font-bold">H3</span></Tool>
        <Tool cmd="formatBlock" val="P" title="正文"><span className="text-xs">正文</span></Tool>
        <span className="mx-1 h-5 w-px bg-white/10" />
        <Tool cmd="bold" title="加粗"><span className="text-sm font-bold">B</span></Tool>
        <Tool cmd="italic" title="斜体"><span className="text-sm italic">I</span></Tool>
        <Tool cmd="underline" title="下划线"><span className="text-sm underline">U</span></Tool>
        <Tool cmd="strikeThrough" title="删除线"><span className="text-sm line-through">S</span></Tool>
        <Tool cmd="hiliteColor" val="rgba(167,139,250,.35)" title="高亮"><I d="m9 11-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" /></Tool>
        <span className="mx-1 h-5 w-px bg-white/10" />
        <Tool cmd="insertUnorderedList" title="无序列表"><I d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" /></Tool>
        <Tool cmd="insertOrderedList" title="有序列表"><I d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1" /></Tool>
        <Tool cmd="formatBlock" val="BLOCKQUOTE" title="引用"><I d="M3 21c3 0 7-1 7-8V5H3v7h4c0 4-2 5-4 5zM14 21c3 0 7-1 7-8V5h-7v7h4c0 4-2 5-4 5z" /></Tool>
        <Tool cmd="insertHorizontalRule" title="分隔线"><I d="M4 12h16" /></Tool>
        <Tool cmd="removeFormat" title="清除格式"><I d="M4 7V4h16v3M5 20h6M13 4 8 20M15 15l5 5M20 15l-5 5" /></Tool>
        <button type="button" title="插入当前画面" onMouseDown={e => e.preventDefault()} onClick={insertShot} className="grid h-8 min-w-8 place-items-center rounded-lg px-1.5 text-ink-2 transition hover:bg-white/10 hover:text-white">
          <I d="M3 7a2 2 0 0 1 2-2h3l2-2h4l2 2h3a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />
        </button>
      </div>
      <div className="rounded-b-2xl border border-white/10 bg-white/[.03] px-5 pb-6 pt-5 sm:px-8">
        <input value={title} onChange={e => { setTitle(e.target.value); scheduleSave({ title: e.target.value }) }}
          className="w-full bg-transparent text-center text-2xl font-bold text-white outline-none placeholder:text-ink-3" placeholder="文章标题" aria-label="文章标题" />
        <div ref={ed} contentEditable suppressContentEditableWarning onInput={onInput} spellCheck={false}
          className="article-body mt-5 min-h-[40vh] outline-none" aria-label="图文正文" />
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-ink-3">
        <span>{article.model} · {STYLES.find(s => s.id === article.style)?.label}{article.withShots ? ' · 含视频截图' : ''}</span>
        <span>{saving === 'saving' ? '保存中…' : saving === 'saved' ? '已自动保存' : ''} · {chars.toLocaleString()} 字</span>
      </div>
    </div>
  )
}
