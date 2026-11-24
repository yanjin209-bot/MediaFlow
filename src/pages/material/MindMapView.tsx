// 思维导图：横向树布局，节点可折叠、点击跳转到对应时间；导出 Markdown / SVG / PNG
import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { useMat, latestTask } from './ctx'
import { isActiveTask } from '../../lib/api'
import { fmtMs, saveText } from '../../lib/format'
import { ErrorNote, Progress, useToast } from '../../ui/bits'
import type { MindNode } from '../../../shared/types'

const COL = [0, 250, 480, 690] // 各层的横坐标
const ROW_H = 46
const COLORS = ['#A78BFA', '#7FB2FF', '#F59AD8', '#6EE7C8', '#FCD38A', '#9FB4FF', '#D6A6FF']

interface Laid { node: MindNode; key: string; depth: number; x: number; y: number; w: number; color: string; parent?: Laid; collapsed: boolean; hasKids: boolean }

const textW = (s: string, size: number) => [...s].reduce((n, ch) => n + (/[　-鿿＀-￯]/.test(ch) ? size : size * 0.58), 0)

function layout(root: MindNode, collapsed: Set<string>) {
  const out: Laid[] = []
  let row = 0
  const walk = (n: MindNode, depth: number, key: string, color: string, parent?: Laid): number => {
    const size = depth === 0 ? 17 : depth === 1 ? 15 : 13
    const w = Math.min(textW(n.title, size) + (depth === 0 ? 40 : 28), depth === 0 ? 240 : 220)
    const isCollapsed = collapsed.has(key)
    const self: Laid = { node: n, key, depth, x: COL[Math.min(depth, 3)], y: 0, w, color, parent, collapsed: isCollapsed, hasKids: n.children.length > 0 }
    out.push(self)
    if (!n.children.length || isCollapsed) { self.y = row++ * ROW_H; return self.y }
    const ys = n.children.map((c, i) => walk(c, depth + 1, `${key}.${i}`, depth === 0 ? COLORS[i % COLORS.length] : color, self))
    self.y = (ys[0] + ys[ys.length - 1]) / 2
    return self.y
  }
  walk(root, 0, '0', '#C9B8FF')
  return { nodes: out, height: Math.max(1, row) * ROW_H }
}

function toMarkdown(n: MindNode, depth = 0): string {
  const line = depth === 0 ? `# ${n.title}` : `${'  '.repeat(depth - 1)}- ${n.title}${n.start != null ? `（${fmtMs(n.start)}）` : ''}`
  return [line, ...n.children.map(c => toMarkdown(c, depth + 1))].join('\n')
}

export function MindMapView({ lang, provider }: { lang: string; provider?: string }) {
  const { d, run, seek, refresh } = useMat()
  const toast = useToast()
  const task = latestTask(d.tasks, 'mindmap')
  const busy = !!task && isActiveTask(task)
  const map = (task?.resultId && d.mindmaps.find(x => x.id === task.resultId)) || d.mindmaps[0]
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  // null 表示自动适应面板宽度
  const [zoomSet, setZoom] = useState<number | null>(null)
  const [boxW, setBoxW] = useState(0)
  const svgRef = useRef<SVGSVGElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; l: number; t: number } | null>(null)
  const laid = useMemo(() => (map ? layout(map.root, collapsed) : null), [map, collapsed])
  const hasTranscript = d.transcripts.length > 0
  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(([e]) => setBoxW(e.contentRect.width))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [map?.id])
  useEffect(() => { setZoom(null) }, [map?.id])

  const generate = () => run('mindmap', provider ? { lang, provider } : { lang })
  const toggle = (k: string) => setCollapsed(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })

  const exportSvg = () => {
    if (!svgRef.current) return
    const clone = svgRef.current.cloneNode(true) as SVGSVGElement
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bg.setAttribute('width', '100%'); bg.setAttribute('height', '100%'); bg.setAttribute('fill', '#14163A')
    clone.insertBefore(bg, clone.firstChild)
    return new XMLSerializer().serializeToString(clone)
  }
  const downloadPng = () => {
    const svg = exportSvg(); if (!svg || !svgRef.current) return
    const w = Number(svgRef.current.getAttribute('width')), h = Number(svgRef.current.getAttribute('height'))
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = w * 2; c.height = h * 2
      const g = c.getContext('2d')!; g.scale(2, 2); g.drawImage(img, 0, 0)
      c.toBlob(blob => {
        if (!blob) return
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = `${map!.root.title}.png`
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      })
    }
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  }

  if (!map) {
    return (
      <div className="grid place-items-center py-10 text-center">
        <div className="mb-3 text-sm text-ink-2">把内容整理成可折叠、可跳转的思维导图</div>
        {busy ? <div className="w-full max-w-xs"><div className="mb-2 text-xs text-ink-3">{task?.message || task?.stageLabel}</div><Progress value={task!.progress} status={task!.status} /></div>
          : <button className="btn btn-primary btn-sm" disabled={!hasTranscript} onClick={generate}>生成思维导图</button>}
        {!hasTranscript && <div className="mt-2 text-xs text-ink-3">需要先有字幕原文（生成总结或语音识别）</div>}
        {task?.error && !busy && <div className="mt-3 w-full"><ErrorNote error={task.error} /></div>}
      </div>
    )
  }

  const H = laid!.height + 40
  const W = Math.max(...laid!.nodes.map(n => n.x + n.w + (n.node.start != null ? 60 : 20))) + 40
  const fit = boxW ? Math.max(0.45, Math.min(1, (boxW - 8) / W)) : 1
  const zoom = zoomSet ?? fit
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={generate}>{busy ? '生成中…' : '重新生成'}</button>
        <div className="seg !p-0.5">
          <button className="!h-7 !px-2.5" onClick={() => setZoom(Math.max(0.4, +(zoom - 0.1).toFixed(2)))} aria-label="缩小">−</button>
          <button className="!h-7 !px-2.5 !text-xs" onClick={() => setZoom(null)} title="适应宽度">{Math.round(zoom * 100)}%</button>
          <button className="!h-7 !px-2.5" onClick={() => setZoom(Math.min(1.8, +(zoom + 0.1).toFixed(2)))} aria-label="放大">+</button>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(laid!.nodes.filter(n => n.depth === 1 && n.hasKids).map(n => n.key)))}>{collapsed.size ? '全部展开' : '收起分支'}</button>
        <div className="ml-auto flex gap-1.5">
          <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard.writeText(toMarkdown(map.root)).then(() => toast('已复制 Markdown 大纲', 'ok'))}>复制大纲</button>
          <button className="btn btn-ghost btn-sm" onClick={downloadPng}>导出图片</button>
          <button className="btn btn-ghost btn-sm" onClick={() => { const s = exportSvg(); if (s) saveText(`${map.root.title}.svg`, s, 'image/svg+xml') }}>SVG</button>
        </div>
      </div>
      {busy && <Progress value={task!.progress} status={task!.status} className="mb-3" />}
      <div ref={box} className="scroll-thin relative max-h-[62vh] cursor-grab overflow-auto rounded-2xl border border-white/[.06] bg-[#0F1233]/60 active:cursor-grabbing"
        onPointerDown={e => { if ((e.target as Element).closest('[data-node]')) return; drag.current = { x: e.clientX, y: e.clientY, l: box.current!.scrollLeft, t: box.current!.scrollTop } }}
        onPointerMove={e => { if (!drag.current) return; box.current!.scrollLeft = drag.current.l - (e.clientX - drag.current.x); box.current!.scrollTop = drag.current.t - (e.clientY - drag.current.y) }}
        onPointerUp={() => { drag.current = null }} onPointerLeave={() => { drag.current = null }}>
        <svg ref={svgRef} width={W * zoom} height={H * zoom} viewBox={`0 0 ${W} ${H}`} className="block select-none" style={{ fontFamily: 'Sora, "Microsoft YaHei", sans-serif' }}>
          <g transform="translate(20,20)">
            {laid!.nodes.filter(n => n.parent).map(n => {
              const p = n.parent!, x1 = p.x + p.w, y1 = p.y + 16, x2 = n.x, y2 = n.y + 16, mx = (x1 + x2) / 2
              return <motion.path key={'l' + n.key} initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: 0.75 }} transition={{ duration: 0.5 }}
                d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} fill="none" stroke={n.color} strokeWidth={n.depth === 1 ? 2.4 : 1.6} />
            })}
            {laid!.nodes.map(n => {
              const root = n.depth === 0
              return (
                <motion.g key={n.key} data-node initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.35, delay: Math.min(n.depth * 0.06, 0.2) }}
                  style={{ cursor: n.node.start != null ? 'pointer' : 'default' }} onClick={() => n.node.start != null && seek(n.node.start / 1000)}>
                  <title>{n.node.start != null ? `跳转到 ${fmtMs(n.node.start)}` : n.node.title}</title>
                  <rect x={n.x} y={n.y} width={n.w} height={32} rx={root ? 16 : 10}
                    fill={root ? 'url(#mm-root)' : n.depth === 1 ? `${n.color}33` : 'rgba(255,255,255,0.05)'} stroke={root ? 'none' : `${n.color}${n.depth === 1 ? 'AA' : '55'}`} strokeWidth={1.2} />
                  <text x={n.x + (root ? 20 : 14)} y={n.y + 21} fontSize={root ? 17 : n.depth === 1 ? 15 : 13} fontWeight={root || n.depth === 1 ? 700 : 400} fill={root ? '#fff' : '#ECEAFF'}>
                    {n.node.title.length > 16 && !root ? n.node.title.slice(0, 15) + '…' : n.node.title}
                  </text>
                  {n.node.start != null && !root && <text x={n.x + n.w + (n.hasKids ? 14 : 6)} y={n.y + 20} fontSize={10} fill="#9FB4FF" fontFamily="JetBrains Mono, monospace">{fmtMs(n.node.start)}</text>}
                  {n.hasKids && !root && (
                    <g onClick={e => { e.stopPropagation(); toggle(n.key) }} style={{ cursor: 'pointer' }}>
                      <circle cx={n.x + n.w} cy={n.y + 16} r={8} fill="#1B1A45" stroke={n.color} strokeWidth={1.4} />
                      <text x={n.x + n.w} y={n.y + 20} fontSize={12} textAnchor="middle" fill={n.color}>{n.collapsed ? '+' : '−'}</text>
                    </g>
                  )}
                </motion.g>
              )
            })}
          </g>
          <defs><linearGradient id="mm-root" x1="0" x2="1"><stop offset="0" stopColor="#7C8CFF" /><stop offset="1" stopColor="#B07BFF" /></linearGradient></defs>
        </svg>
      </div>
      <div className="mt-2 text-[11px] text-ink-3">点击节点跳转到对应时间 · 拖动画布平移 · {map.model}</div>
    </div>
  )
}
