import { useState } from 'react'
import { Link } from 'react-router-dom'
import { motion, AnimatePresence } from 'motion/react'
import { useHealth } from '../lib/api'
import { Check } from '../ui/bits'

const ease = [0.22, 1, 0.36, 1] as const

const STEPS = [
  { t: '导入素材', d: '在工作台粘贴视频 / 音乐链接或整段分享文案，也可以点击或拖拽上传本地文件。同一来源只保留一个素材条目。', to: '/' },
  { t: '选择操作', d: '视频总结、下载、格式转换、提取音轨、字幕和去水印都基于同一份素材，可以同时进行。', to: '/tools' },
  { t: '查看进度', d: '任务中心显示每个任务的真实阶段与进度；刷新页面后状态从服务端恢复，失败可重试，总结失败时可「仅重试摘要」。', to: '/tasks' },
  { t: '阅读与下载', d: '总结页可点击时间戳跳转播放、搜索字幕、向 AI 提问；转换产物可预览、下载或继续转换。', to: '/workspace' },
]

const FAQ = [
  { q: '支持哪些格式？', a: '导入：MP4、MOV、WebM、MP3、WAV、M4A、FLAC。输出：视频 MP4 / WebM，音频 MP3 / WAV / M4A / FLAC；提取音轨可输出 MP3 / M4A / WAV。容器与编码兼容时直接换封装，不重新编码。' },
  { q: 'AI 总结用的是哪个模型？', a: '在「设置 → AI 模型」中配置。支持 Claude、OpenAI、Gemini、DeepSeek、通义千问、Kimi、智谱、豆包、硅基流动、OpenRouter，以及任意 OpenAI 兼容服务或本地 Ollama。总结页也可以临时切换模型。' },
  { q: '为什么有的视频无法生成总结？', a: '总结依据带时间轴的原文：优先读取平台字幕或你上传的 SRT / VTT 字幕；没有字幕（包括字幕烧录在画面里）时，会用语音识别从音轨转写。请先在「设置 → 语音识别」开启本地 Whisper 或配置云服务。' },
  { q: '抖音、YouTube、Bilibili 链接无法解析？', a: '抖音需要在 .env 配置解析服务地址（DOUYIN_PARSER_URL）；YouTube 与 Bilibili 需要服务器安装 yt-dlp。可在设置页查看各项能力是否就绪；音视频直链与本地文件始终可用。' },
  { q: '我的文件和密钥安全吗？', a: '素材与结果按访客隔离，其他访客无法读取；转换产物按设定时间自动清理。模型密钥只保存在运行服务的电脑上，页面只显示首尾几位。请只处理你有权下载与编辑的内容。' },
]

export default function Guide() {
  const h = useHealth()
  const [open, setOpen] = useState<number | null>(0)
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-16 pt-28 sm:px-6">
      <motion.h1 initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease }} className="text-glow text-[34px] font-bold text-white">使用指南</motion.h1>
      <p className="mt-2 text-ink-2">四步完成一次处理，所有操作共享同一份素材。</p>

      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => (
          <motion.div key={s.t} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.05 * i, ease }}>
            <Link to={s.to} className="glass group block h-full rounded-[24px] p-5 transition-transform duration-500 [transition-timing-function:var(--ease-spring)] hover:-translate-y-1">
              <div className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-[#5B8CFF] to-[#9A7CFF] font-mono text-sm font-bold text-white shadow-[0_8px_20px_-8px_rgba(120,110,255,.9)]">0{i + 1}</div>
              <div className="mt-4 text-[17px] font-bold text-white">{s.t}</div>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{s.d}</p>
            </Link>
          </motion.div>
        ))}
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_320px]">
        <section>
          <h2 className="mb-4 text-xl font-bold text-white">常见问题</h2>
          <div className="space-y-3">
            {FAQ.map((f, i) => (
              <div key={f.q} className="panel overflow-hidden">
                <button className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left" onClick={() => setOpen(o => (o === i ? null : i))} aria-expanded={open === i}>
                  <span className="font-semibold text-white">{f.q}</span>
                  <svg viewBox="0 0 24 24" className={`h-4 w-4 shrink-0 text-ink-3 transition-transform duration-300 ${open === i ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
                </button>
                <AnimatePresence initial={false}>
                  {open === i && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease }}>
                      <p className="px-5 pb-5 text-sm leading-relaxed text-ink-2">{f.a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ))}
          </div>
        </section>
        <aside className="panel h-fit p-5">
          <h2 className="font-bold text-white">当前服务能力</h2>
          {!h ? <div className="mt-3 text-sm text-ink-3">检测中…</div> : (
            <div className="mt-4 grid gap-3">
              <Check ok={h.ffmpeg && h.ffprobe}>FFmpeg 转换引擎</Check>
              <Check ok={h.llmReady}>AI 模型{h.llmReady ? `：${h.llmLabel}` : '（未配置）'}</Check>
              <Check ok={h.ytdlp}>YouTube / Bilibili 解析</Check>
              <Check ok={h.douyinProvider}>抖音解析服务</Check>
              <Check ok={h.asr}>语音识别：{h.asrLabel}</Check>
            </div>
          )}
          <Link to="/settings" className="btn btn-ghost btn-sm mt-5 w-full">前往设置</Link>
        </aside>
      </div>
    </div>
  )
}
