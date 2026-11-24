import type { Platform, Segment, TaskType } from '../../shared/types'

export const fmtTime = (sec: number | null | undefined) => {
  if (sec === null || sec === undefined || !isFinite(sec)) return '--:--'
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m).padStart(2, '0')) + ':' + String(ss).padStart(2, '0')
}
export const fmtMs = (ms: number) => fmtTime(ms / 1000)

export const fmtBytes = (b: number | null | undefined) => {
  if (!b && b !== 0) return '未知大小'
  if (b < 1024) return `${b} B`
  if (b < 1048576) return `${(b / 1024).toFixed(0)} KB`
  if (b < 1073741824) return `${(b / 1048576).toFixed(1)} MB`
  return `${(b / 1073741824).toFixed(2)} GB`
}

export const fmtAgo = (iso: string) => {
  const d = (Date.now() - Date.parse(iso)) / 1000
  if (d < 60) return '刚刚'
  if (d < 3600) return `${Math.floor(d / 60)} 分钟前`
  if (d < 86400) return `${Math.floor(d / 3600)} 小时前`
  return new Date(iso).toLocaleDateString('zh-CN')
}

export const PLATFORM_LABEL: Record<Platform, string> = {
  douyin: '抖音', youtube: 'YouTube', bilibili: 'Bilibili', netease: '网易云音乐', qqmusic: 'QQ 音乐', kugou: '酷狗音乐',
  direct: '直链', upload: '本地上传', unknown: '未知',
}

export const TASK_LABEL: Record<TaskType, string> = {
  download: '下载', convert: '格式转换', extract_audio: '提取音轨', summarize: 'AI 总结', watermark: '去除水印', transcribe: '语音转写', translate: '字幕翻译', mindmap: '思维导图', article: '视频转图文',
}

export const LANGS = [
  { id: 'zh-CN', label: '简体中文' }, { id: 'zh-TW', label: '繁體中文' }, { id: 'en', label: 'English' }, { id: 'ja', label: '日本語' }, { id: 'ko', label: '한국어' },
]

/** 原站定位链接：原站播放器不支持内嵌时使用（FR-06） */
export function seekUrl(platform: Platform, url: string | undefined, sec: number) {
  if (!url) return null
  const t = Math.floor(sec)
  try {
    const u = new URL(url)
    if (platform === 'youtube') { u.searchParams.set('t', `${t}s`); return u.toString() }
    if (platform === 'bilibili') { u.searchParams.set('t', String(t)); return u.toString() }
  } catch { /* ignore */ }
  return null
}

const srtTime = (ms: number, sep = ',') => {
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, r = Math.floor(ms % 1000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(r).padStart(3, '0')}`
}
export const toSrt = (segs: Segment[]) => segs.map((s, k) => `${k + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${s.text}\n`).join('\n')
export const toVtt = (segs: Segment[]) => 'WEBVTT\n\n' + segs.map(s => `${srtTime(s.start, '.')} --> ${srtTime(s.end, '.')}\n${s.text}\n`).join('\n')
export const toTxt = (segs: Segment[]) => segs.map(s => `[${fmtMs(s.start)}] ${s.text}`).join('\n')

export function saveText(name: string, text: string, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }))
  const a = document.createElement('a'); a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
