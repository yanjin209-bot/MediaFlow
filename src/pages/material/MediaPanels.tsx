import { useMemo, useRef, useState, useEffect } from 'react'
import { motion } from 'motion/react'
import { useMat, latestTask } from './ctx'
import { Option, TaskStack, Unavailable, FileChip } from './common'
import { useHealth, isActiveTask } from '../../lib/api'
import { fmtBytes, fmtTime } from '../../lib/format'
import { Progress, useToast } from '../../ui/bits'
import type { FileRec } from '../../../shared/types'

// ---------- 下载（视频 / 音乐） ----------
export function DownloadPanel() {
  const { d, run } = useMat()
  const m = d.material
  const [fmt, setFmt] = useState(m.formats[0]?.id)
  const cap = m.capabilities.download
  const isAudio = m.mediaKind === 'audio'
  const cur = latestTask(d.tasks, 'download', t => (t.params as any).formatId === fmt)
  return (
    <div>
      <h3 className="text-lg font-semibold">{isAudio ? '下载音乐' : '下载视频'}</h3>
      <p className="mt-1 text-sm text-ink-3">{isAudio ? '显示实际音质；下载完成后校验格式与时长再交付，可继续转格式。' : '有无水印源时直接导出，保留原始清晰度与音轨，全程不叠加 Logo、片头或片尾。'}</p>
      {isAudio && m.musicAvailability && (
        <div className="mt-4 flex gap-2">
          <span className={`chip ${m.musicAvailability === 'full' ? '!bg-ok/15 !text-emerald-300' : '!bg-warn/15 !text-amber-200'}`}>{m.musicAvailability === 'full' ? '整曲可下载' : m.musicAvailability === 'preview' ? '仅试听' : '暂不可用'}</span>
          {m.artist && <span className="chip">{m.artist}</span>}
        </div>
      )}
      {!cap.ok ? <div className="mt-5"><Unavailable reason={cap.reason} /></div> : (
        <>
          <div className="mt-5 space-y-2">
            {m.formats.map(f => (
              <Option key={f.id} on={fmt === f.id} onClick={() => setFmt(f.id)} title={f.label}
                sub={[f.noWatermark ? '无水印' : null, f.note, f.height ? `${f.height}p` : null].filter(Boolean).join(' · ') || undefined}
                right={<span className="text-xs tabular-nums text-ink-3">{f.sizeBytes ? '约 ' + fmtBytes(f.sizeBytes) : '大小以实际为准'}</span>} />
            ))}
          </div>
          <button className="btn btn-primary mt-5 h-12 w-full" disabled={!!cur && isActiveTask(cur)} onClick={() => run('download', { formatId: fmt })}>
            {cur && isActiveTask(cur) ? `${cur.stageLabel}${cur.progress !== null ? ' ' + Math.round(cur.progress * 100) + '%' : '…'}` : isAudio ? '下载音频' : '下载视频'}
          </button>
          {cur && isActiveTask(cur) && <Progress value={cur.progress} status={cur.status} className="mt-3" />}
        </>
      )}
      <TaskStack types={['download']} />
    </div>
  )
}

// ---------- 格式转换 / 音轨提取 ----------
const VIDEO_TARGETS = ['mp4', 'webm']
const AUDIO_TARGETS = ['mp3', 'wav', 'm4a', 'flac']
const EXTRACT_TARGETS = ['mp3', 'm4a', 'wav']

function estimate(src: { kind: string; sizeBytes?: number | null; durationSec?: number | null; width?: number | null; height?: number | null; videoCodec?: string | null; audioCodec?: string | null; ext?: string }, target: string, height: number | null, br: number | null) {
  const dur = src.durationSec || 0
  if (!dur) return null
  if (VIDEO_TARGETS.includes(target)) {
    const copy = !height && (target === 'mp4' ? ['h264', 'hevc'].includes(src.videoCodec || '') : ['vp8', 'vp9', 'av1'].includes(src.videoCodec || ''))
    if (copy) return src.sizeBytes ?? null
    const short = Math.min(src.width || 1280, src.height || 720)
    const h = height || short
    const ratio = (h / 720) ** 2
    return Math.round(((target === 'mp4' ? 2500 : 1800) * ratio + 192) * 125 * dur)
  }
  const kbps = target === 'wav' ? 1411 : target === 'flac' ? 800 : br || (target === 'mp3' ? 320 : 256)
  return Math.round(kbps * 125 * dur)
}

export function ConvertPanel({ mode }: { mode: 'convert' | 'extract' }) {
  const { d, run } = useMat()
  const health = useHealth()
  const m = d.material
  const cap = mode === 'extract' ? m.capabilities.extract : m.capabilities.convert
  // 可选源：原文件 + 已完成的产物（产物可继续转换，FR-16）
  const sources = useMemo(() => {
    const list: { id: string | null; label: string; f?: FileRec }[] = [{ id: null, label: m.localFileId ? '原素材文件' : '原素材（将先获取源文件）' }]
    for (const f of d.files.filter(f => f.role === 'output' && !(f as any).expired && (mode === 'extract' ? f.kind === 'video' : true))) list.push({ id: f.id, label: f.name, f })
    return list
  }, [d.files, m.localFileId, mode])
  const [srcId, setSrcId] = useState<string | null>(null)
  const srcFile = srcId ? d.files.find(f => f.id === srcId) : m.localFileId ? d.files.find(f => f.id === m.localFileId) : null
  const srcKind = srcFile ? srcFile.kind : m.mediaKind
  const srcInfo = srcFile ?? { kind: m.mediaKind, sizeBytes: m.sizeBytes, durationSec: m.durationSec, width: m.width, height: m.height, videoCodec: m.videoCodec, audioCodec: m.audioCodec }
  const targets = mode === 'extract' ? EXTRACT_TARGETS : srcKind === 'audio' ? AUDIO_TARGETS : VIDEO_TARGETS
  const [target, setTarget] = useState(targets[0])
  useEffect(() => { if (!targets.includes(target)) setTarget(targets[0]) }, [targets.join()])
  const short = srcInfo.width && srcInfo.height ? Math.min(srcInfo.width, srcInfo.height) : null
  const heights = [2160, 1440, 1080, 720, 480, 360].filter(h => !short || h < short)
  const [height, setHeight] = useState<number | null>(null)
  const presets = target === 'mp3' ? health?.presets.mp3 || [128, 192, 256, 320] : target === 'm4a' ? health?.presets.m4a || [96, 128, 192, 256] : []
  const [br, setBr] = useState<number | null>(null)
  useEffect(() => { setBr(null) }, [target])
  const isVideoTarget = VIDEO_TARGETS.includes(target)
  const est = estimate(srcInfo as any, target, isVideoTarget ? height : null, br)
  const params: Record<string, unknown> = { target, ...(srcId ? { fileId: srcId } : {}), ...(isVideoTarget && height ? { height } : {}), ...(br ? { bitrateKbps: br } : {}) }
  const type = mode === 'extract' ? 'extract_audio' : 'convert'
  const cur = latestTask(d.tasks, type, t => JSON.stringify(t.params) === JSON.stringify(params))
  const sameCodecHint = !isVideoTarget && !br && ((target === 'm4a' && srcInfo.audioCodec === 'aac') || (target === 'mp3' && srcInfo.audioCodec === 'mp3'))

  return (
    <div>
      <h3 className="text-lg font-semibold">{mode === 'extract' ? '提取音轨' : '格式转换'}</h3>
      <p className="mt-1 text-sm text-ink-3">{mode === 'extract' ? '从视频中导出纯音频；所选容器支持源编码时直接复制，优先保留原音质。' : '容器与编码兼容时直接换封装以保留源画质和音质，其余情况转码；完成后核对实际格式与时长。'}</p>
      {!cap.ok ? <div className="mt-5"><Unavailable reason={cap.reason} /></div> : (
        <div className="mt-5 space-y-5">
          {sources.length > 1 && (
            <div>
              <div className="label mb-2">源文件</div>
              <select className="field" value={srcId || ''} onChange={e => setSrcId(e.target.value || null)}>
                {sources.map(s => <option key={s.id || 'orig'} value={s.id || ''}>{s.label}</option>)}
              </select>
            </div>
          )}
          <div>
            <div className="label mb-2">目标格式</div>
            <div className="seg">{targets.map(t => <button key={t} data-on={target === t} onClick={() => setTarget(t)}>{t.toUpperCase()}</button>)}</div>
            {mode === 'convert' && srcKind === 'video' && <div className="mt-2 text-xs text-ink-3">需要纯音频？请使用「提取音轨」。</div>}
          </div>
          {isVideoTarget && (
            <div>
              <div className="label mb-2">分辨率</div>
              <div className="flex flex-wrap gap-2">
                <button className={`h-8 rounded-full px-3 text-xs ring-1 transition ${height === null ? 'bg-[#7B6CFF] text-white ring-[#7B6CFF]' : 'bg-white/10 ring-ink/10'}`} onClick={() => setHeight(null)}>原分辨率{short ? ` ${short}p` : ''}</button>
                {heights.map(h => <button key={h} className={`h-8 rounded-full px-3 text-xs ring-1 transition ${height === h ? 'bg-[#7B6CFF] text-white ring-[#7B6CFF]' : 'bg-white/10 ring-ink/10'}`} onClick={() => setHeight(h)}>{h}p</button>)}
              </div>
            </div>
          )}
          {presets.length > 0 && (
            <div>
              <div className="label mb-2">码率预设</div>
              <div className="flex flex-wrap gap-2">
                <button className={`h-8 rounded-full px-3 text-xs ring-1 transition ${br === null ? 'bg-[#7B6CFF] text-white ring-[#7B6CFF]' : 'bg-white/10 ring-ink/10'}`} onClick={() => setBr(null)}>{sameCodecHint ? '保持原码率（直接复制）' : '默认'}</button>
                {presets.map(p => <button key={p} className={`h-8 rounded-full px-3 text-xs ring-1 transition ${br === p ? 'bg-[#7B6CFF] text-white ring-[#7B6CFF]' : 'bg-white/10 ring-ink/10'}`} onClick={() => setBr(p)}>{p} kbps</button>)}
              </div>
            </div>
          )}
          {(target === 'wav' || target === 'flac') && <div className="text-xs text-ink-3">无损编码输出，保留声道与采样率；源为有损格式时不会提升音质。</div>}
          <div className="rounded-2xl bg-gradient-to-r from-glacier/15 via-dream/10 to-sakura/15 px-4 py-3 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <span>输出 <b>{target.toUpperCase()}</b>{isVideoTarget ? ` · ${height ? height + 'p' : '原分辨率'}` : ''}{br ? ` · ${br} kbps` : ''}</span>
              <span className="text-ink-3">预计 {est ? fmtBytes(est) : '未知大小'} · {fmtTime(srcInfo.durationSec)}</span>
            </div>
          </div>
          <button className="btn btn-primary h-12 w-full" disabled={!!cur && isActiveTask(cur)} onClick={() => run(type, params)}>
            {cur && isActiveTask(cur) ? `${cur.stageLabel}${cur.progress !== null ? ' ' + Math.round(cur.progress * 100) + '%' : '…'}` : mode === 'extract' ? '开始提取' : '开始转换'}
          </button>
          {cur && isActiveTask(cur) && <Progress value={cur.progress} status={cur.status} />}
        </div>
      )}
      <TaskStack types={[type]} />
    </div>
  )
}

// ---------- 已有水印处理（固定区域） ----------
export function WatermarkPanel() {
  const { d, run } = useMat()
  const toast = useToast()
  const m = d.material
  const src = m.localFileId ? d.files.find(f => f.id === m.localFileId && !f.expired) : null
  const fetching = d.tasks.find(t => t.type === 'download' && isActiveTask(t))
  const [t, setT] = useState(0)
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [preview, setPreview] = useState(false)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const dur = src?.durationSec || m.durationSec || 0
  const cur = latestTask(d.tasks, 'watermark')
  if (!m.capabilities.watermark.ok) return <div><h3 className="text-lg font-semibold">去除水印</h3><div className="mt-4"><Unavailable reason={m.capabilities.watermark.reason} /></div></div>
  const rel = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) } }
  const q = rect && preview ? `&x=${rect.x.toFixed(4)}&y=${rect.y.toFixed(4)}&w=${rect.w.toFixed(4)}&h=${rect.h.toFixed(4)}` : ''
  return (
    <div>
      <h3 className="text-lg font-semibold">去除已有水印</h3>
      <p className="mt-1 text-sm text-ink-3">仅用于你有权编辑的素材。框选固定水印区域，预览局部修补效果后生成新 MP4；移动水印暂不支持。</p>
      {!src ? (
        <div className="mt-5 rounded-2xl bg-ink/4 p-4 text-sm">
          需要先获取源文件。
          <button className="btn btn-primary btn-sm ml-3" disabled={!!fetching || !m.capabilities.download.ok} onClick={() => run('download', { formatId: m.formats[0]?.id })}>{fetching ? '获取中…' : '获取源文件'}</button>
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          <div ref={box} className="relative select-none overflow-hidden rounded-2xl bg-[#7B6CFF] touch-none"
            onPointerDown={e => { (e.target as HTMLElement).setPointerCapture(e.pointerId); const p = rel(e); setDrag(p); setRect({ x: p.x, y: p.y, w: 0, h: 0 }); setPreview(false) }}
            onPointerMove={e => { if (!drag) return; const p = rel(e); setRect({ x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) }) }}
            onPointerUp={() => setDrag(null)}>
            <img src={`/api/materials/${m.id}/frame?t=${t.toFixed(2)}${q}`} alt="画面帧" draggable={false} className="block w-full" />
            {rect && rect.w > 0 && (
              <motion.div className="pointer-events-none absolute rounded-md border-2 border-sakura bg-sakura/15 shadow-[0_0_0_9999px_rgba(0,0,0,.25)]"
                style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }} />
            )}
            {!rect && <div className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-xs text-white/80">在画面上拖动以框选水印</div>}
          </div>
          <div>
            <div className="label mb-1.5 flex justify-between"><span>抽查时间点</span><span className="tabular-nums">{fmtTime(t)}</span></div>
            <input type="range" min={0} max={Math.max(0, dur - 0.1)} step={0.1} value={t} onChange={e => setT(Number(e.target.value))} className="w-full accent-[#A78BFA]" />
            <div className="mt-2 flex gap-2">
              {[['开头', 0.05], ['中段', 0.5], ['结尾', 0.95]].map(([l, k]) => <button key={l as string} className="btn btn-ghost btn-sm" onClick={() => setT(dur * (k as number))}>{l}</button>)}
            </div>
          </div>
          <div className="flex gap-2">
            <button className="btn btn-ghost flex-1" disabled={!rect || rect.w < 0.005} onClick={() => setPreview(p => !p)}>{preview ? '查看原画面' : '预览处理效果'}</button>
            <button className="btn btn-primary flex-1" disabled={!rect || rect.w < 0.005 || (!!cur && isActiveTask(cur))}
              onClick={() => { if (rect) run('watermark', rect).then(x => x && toast('已开始处理', 'ok')) }}>
              {cur && isActiveTask(cur) ? `处理中${cur.progress !== null ? ' ' + Math.round(cur.progress * 100) + '%' : '…'}` : '生成新 MP4'}
            </button>
          </div>
          {src && <div className="text-xs text-ink-3">原文件始终保留，可随时下载：</div>}
          {src && <FileChip f={src} />}
        </div>
      )}
      <TaskStack types={['watermark']} />
    </div>
  )
}
