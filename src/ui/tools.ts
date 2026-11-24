import type { ModelKey } from '../three/models'

export type ToolRoute = 'download' | 'music' | 'convert' | 'summary' | 'extract' | 'subtitle'
export interface ToolDef { route: ToolRoute; model: ModelKey; title: string; short: string; desc: string; hint: string; accent: string; art: string }

// 顺序与参考设计一致
export const TOOLS: ToolDef[] = [
  { route: 'download', model: 'video', title: '视频下载', short: '解析链接 · 高清保存', desc: '抖音、YouTube、Bilibili 无水印导出，原画质与音轨完整保留', hint: '粘贴视频链接或分享文案', accent: '#A78BFA', art: '/art/video.webp' },
  { route: 'convert', model: 'convert', title: '格式转换', short: '多格式互转 · 保留画质', desc: 'MP4 / MOV / WebM 与 MP3 / WAV / M4A / FLAC 互转，兼容时直接换封装', hint: '上传文件或选择已有素材', accent: '#93C5FD', art: '/art/convert.webp' },
  { route: 'music', model: 'music', title: '音乐下载', short: '获取音频 · 保留音质', desc: '可下载音频直链整曲交付，显示实际音质，可继续转格式', hint: '粘贴音乐链接', accent: '#F9A8D4', art: '/art/music.webp' },
  { route: 'summary', model: 'summary', title: 'AI 视频总结', short: '智能摘要 · 章节提取', desc: '复用已有字幕，生成概览、可追溯要点与带时间戳的章节', hint: '粘贴课程、访谈或会议链接', accent: '#8B6CF6', art: '/art/summary.webp' },
  { route: 'extract', model: 'extract', title: '音频提取', short: '从视频中提取音轨', desc: '从视频提取音轨，导出 MP3、M4A 或 WAV，优先保留原音质', hint: '上传视频或粘贴链接', accent: '#7DD3FC', art: '/art/extract.webp' },
  { route: 'subtitle', model: 'subtitle', title: '字幕生成', short: '字幕原文 · 导出 SRT', desc: '读取平台字幕或上传字幕，搜索、校对并导出 SRT / VTT', hint: '粘贴带字幕的视频链接', accent: '#F0ABFC', art: '/art/subtitle.webp' },
]
export const toolByRoute = (r?: string) => TOOLS.find(t => t.route === r)
