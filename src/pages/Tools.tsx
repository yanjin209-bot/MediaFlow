import { useParams, Navigate } from 'react-router-dom'
import { motion } from 'motion/react'
import { useRef } from 'react'
import { ToolCard } from '../ui/ToolCard'
import { TOOLS, toolByRoute } from '../ui/tools'
import { SmartInput } from '../ui/SmartInput'
import { ModelView } from '../three/Views'
import { newInteract } from '../three/interaction'
import { RecentMaterials } from './Workspace'
import { useHealth } from '../lib/api'
import { Check } from '../ui/bits'

export function ToolsIndex() {
  return (
    <div className="mx-auto max-w-[1240px] px-5 pb-24 pt-32 md:px-8">
      <h1 className="text-glow text-[34px] font-bold tracking-tight text-white">全部工具</h1>
      <p className="mt-2 text-white/90">所有操作共享同一份素材：导入一次，即可下载、总结和转换。</p>
      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {TOOLS.map((t, i) => <ToolCard key={t.route} tool={t} index={i} />)}
      </div>
    </div>
  )
}

const NOTES: Record<string, (h: ReturnType<typeof useHealth>) => React.ReactNode> = {
  download: h => <><Check ok={!!h?.douyinProvider}>抖音解析{h?.douyinProvider ? '已配置' : '未配置'}</Check><Check ok={!!h?.ytdlp}>YouTube / Bilibili {h?.ytdlp ? '可用' : '需安装 yt-dlp'}</Check><Check ok>音视频直链可用</Check></>,
  music: () => <><Check ok>音频直链整曲下载</Check><Check ok={false}>音乐平台单曲逐个验收中</Check></>,
  convert: h => <><Check ok={!!h?.ffmpeg}>FFmpeg {h?.ffmpeg ? '就绪' : '缺失'}</Check><Check ok>兼容时直接换封装</Check></>,
  summary: h => <><Check ok={!!h?.llmReady}>生成模型{h?.llmReady ? `：${h.llmLabel}` : '未配置'}</Check><Check ok={!!h?.ytdlp}>平台字幕读取</Check><Check ok={!!h?.asr}>语音识别：{h?.asrLabel || '未配置'}</Check></>,
  extract: h => <><Check ok={!!h?.ffmpeg}>FFmpeg {h?.ffmpeg ? '就绪' : '缺失'}</Check><Check ok>MP3 · M4A · WAV</Check></>,
  subtitle: h => <><Check ok={!!h?.ytdlp}>平台字幕读取</Check><Check ok>SRT / VTT 上传与导出</Check></>,
}

export function ToolEntry() {
  const { tool } = useParams()
  const t = toolByRoute(tool)
  const ix = useRef(newInteract())
  const health = useHealth()
  if (!t) return <Navigate to="/tools" replace />
  return (
    <div className="mx-auto max-w-[1240px] px-5 pb-24 pt-28 md:px-8">
      <section className="grid items-center gap-8 lg:grid-cols-[1fr_1.1fr]">
        <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          className="relative h-[300px] lg:h-[420px]"
          onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); ix.current.x = ((e.clientX - r.left) / r.width) * 2 - 1; ix.current.y = ((e.clientY - r.top) / r.height) * 2 - 1 }}
          onPointerEnter={() => (ix.current.hover = true)} onPointerLeave={() => Object.assign(ix.current, { hover: false, x: 0, y: 0 })}>
          <div className="absolute inset-[15%] rounded-full blur-3xl" style={{ background: `radial-gradient(circle, ${t.accent}66, transparent 70%)` }} />
          <ModelView kind={t.model} ix={ix} className="absolute inset-0" z={5.6} />
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}>
          <div className="mb-4 inline-flex h-8 items-center rounded-full border border-white/40 bg-white/20 px-3.5 text-[13px] font-medium text-white backdrop-blur">{t.title}</div>
          <h1 className="text-glow text-[34px] font-bold leading-tight tracking-tight text-white sm:text-[42px]">{t.desc.split('，')[0]}</h1>
          <p className="mt-3 text-[15px] text-white/90">{t.desc}</p>
          <div className="mt-7"><SmartInput defaultTool={t.route} compact /></div>
          <div className="mt-4 inline-flex flex-wrap gap-x-5 gap-y-2 rounded-2xl bg-white/[.06] px-4 py-2.5">{NOTES[t.route]?.(health)}</div>
        </motion.div>
      </section>
      <section className="mt-16"><RecentMaterials limit={6} tool={t.route} /></section>
    </div>
  )
}
