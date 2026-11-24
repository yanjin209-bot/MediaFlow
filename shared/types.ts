// 前后端共享的数据约定（需求文档第 9 节「首版数据对象」）
export type Platform =
  | 'douyin' | 'youtube' | 'bilibili' | 'netease' | 'qqmusic' | 'kugou' | 'direct' | 'upload' | 'unknown'
export type MediaKind = 'video' | 'audio' | 'unknown'
export type ActionKey = 'download' | 'summarize' | 'convert' | 'extract' | 'watermark'

export interface Capability { ok: boolean; reason?: string }

export interface FormatOption {
  id: string
  label: string
  ext: string
  height?: number | null
  sizeBytes?: number | null
  noWatermark?: boolean
  audioOnly?: boolean
  bitrateKbps?: number | null
  note?: string
}

export interface SubtitleTrack {
  id: string
  lang: string
  label: string
  source: 'platform' | 'platform-auto' | 'upload' | 'asr'
}

export interface Material {
  id: string
  sourceType: 'link' | 'upload'
  platform: Platform
  input: string
  url?: string
  sourceId?: string
  title: string
  artist?: string
  thumbnail?: string
  durationSec: number | null
  mediaKind: MediaKind
  hasVideo: boolean
  hasAudio: boolean
  width?: number | null
  height?: number | null
  container?: string | null
  videoCodec?: string | null
  audioCodec?: string | null
  bitrateKbps?: number | null
  sizeBytes?: number | null
  localFileId?: string | null
  subtitles: SubtitleTrack[]
  formats: FormatOption[]
  capabilities: Record<ActionKey, Capability>
  musicAvailability?: 'full' | 'preview' | 'unavailable'
  createdAt: string
  updatedAt: string
}

export type TaskType = 'download' | 'convert' | 'extract_audio' | 'summarize' | 'watermark' | 'transcribe' | 'translate' | 'mindmap' | 'article'
export type TaskStatus = 'queued' | 'running' | 'done' | 'partial' | 'failed' | 'canceled'

export interface TaskError { code: string; message: string; recover?: string }

export interface Task {
  id: string
  materialId: string
  type: TaskType
  params: Record<string, unknown>
  status: TaskStatus
  stage: string
  stageLabel: string
  /** 0~1，只在有真实进度数据时提供；null 表示进度不可知 */
  progress: number | null
  message?: string
  error?: TaskError
  attempts: number
  outputFileIds: string[]
  transcriptId?: string
  summaryId?: string
  /** 翻译 / 思维导图 / 图文等衍生结果的编号 */
  resultId?: string
  createdAt: string
  updatedAt: string
}

export interface FileRec {
  id: string
  materialId: string
  taskId?: string
  name: string
  ext: string
  mime: string
  sizeBytes: number
  kind: 'video' | 'audio' | 'subtitle' | 'image'
  role: 'original' | 'output'
  durationSec?: number | null
  width?: number | null
  height?: number | null
  videoCodec?: string | null
  audioCodec?: string | null
  bitrateKbps?: number | null
  expiresAt?: string | null
  /** 文件已被清理（下载链接过期） */
  expired?: boolean
  createdAt: string
}

/** 带时轴的文本段，单位毫秒 */
export interface Segment { i: number; start: number; end: number; text: string }

export interface Transcript {
  id: string
  materialId: string
  source: 'platform' | 'platform-auto' | 'upload' | 'asr'
  lang: string
  segments: Segment[]
  createdAt: string
}

export interface KeyPoint { text: string; segIds: number[] }
export interface Chapter { start: number; end: number; title: string; body: string; segIds: number[] }

export interface Summary {
  id: string
  materialId: string
  transcriptId: string
  lang: string
  overview: string
  keyPoints: KeyPoint[]
  chapters: Chapter[]
  coverageNote?: string
  droppedPoints?: number
  model: string
  createdAt: string
}

export interface QAItem {
  id: string
  materialId: string
  transcriptId: string
  question: string
  answer: string
  segIds: number[]
  insufficient: boolean
  createdAt: string
}

export interface Health {
  ffmpeg: boolean
  ffprobe: boolean
  ytdlp: boolean
  /** 是否有可用的生成模型 */
  llmReady: boolean
  /** 当前默认模型，如「DeepSeek · deepseek-chat」 */
  llmLabel: string
  /** 已配置可用的模型服务 */
  llmProviders: { id: string; label: string; model: string }[]
  douyinProvider: boolean
  asr: boolean
  asrLabel: string
  maxUploadMB: number
  maxDurationMin: number
  fileTtlHours: number
}

export interface MaterialDetail {
  material: Material
  tasks: Task[]
  files: FileRec[]
  transcripts: Transcript[]
  summaries: Summary[]
  qa: QAItem[]
  translations: Translation[]
  mindmaps: MindMap[]
  articles: Article[]
}

/** 字幕译文：按段编号对应原文 */
export interface Translation { id: string; materialId: string; transcriptId: string; lang: string; texts: Record<number, string>; model: string; createdAt: string }

/** 思维导图节点：可关联字幕段，点击跳转 */
export interface MindNode { title: string; segIds: number[]; start?: number | null; children: MindNode[] }
export interface MindMap { id: string; materialId: string; transcriptId: string; lang: string; root: MindNode; model: string; createdAt: string }

export type ArticleStyle = 'article' | 'blog' | 'notes' | 'xhs'
/** 视频转图文：可编辑的 HTML 正文 */
export interface Article { id: string; materialId: string; transcriptId: string; lang: string; style: ArticleStyle; title: string; html: string; withShots: boolean; model: string; createdAt: string; updatedAt: string }

