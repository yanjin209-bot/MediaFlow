import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DATA } from './config.ts'
import type { Material, Task, FileRec, Transcript, Summary, QAItem, Translation, MindMap, Article } from '../shared/types.ts'

// 服务端记录带 owner 与本地路径，响应前会剥离
export type SMaterial = Material & { owner: string; subtitlePaths?: Record<string, string>; platformMeta?: any }
export type STask = Task & { owner: string; idemKey: string }
export type SFile = FileRec & { owner: string; path: string }
export type STranscript = Transcript & { owner: string }
export type SSummary = Summary & { owner: string }
export type SQA = QAItem & { owner: string }
export type STranslation = Translation & { owner: string }
export type SMindMap = MindMap & { owner: string }
export type SArticle = Article & { owner: string }

interface DB {
  materials: SMaterial[]
  tasks: STask[]
  files: SFile[]
  transcripts: STranscript[]
  summaries: SSummary[]
  qa: SQA[]
  translations: STranslation[]
  mindmaps: SMindMap[]
  articles: SArticle[]
}

const DB_FILE = path.join(DATA, 'db.json')

function load(): DB {
  const empty: DB = { materials: [], tasks: [], files: [], transcripts: [], summaries: [], qa: [], translations: [], mindmaps: [], articles: [] }
  try {
    const j = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
    delete j.notes // 备忘录功能已移除
    return { ...empty, ...j }
  } catch { return empty }
}

export const db: DB = load()

let timer: NodeJS.Timeout | null = null
export function save() {
  if (timer) return
  timer = setTimeout(() => { timer = null; saveNow() }, 150)
}
export function saveNow() {
  if (timer) { clearTimeout(timer); timer = null }
  const tmp = DB_FILE + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(db))
  fs.renameSync(tmp, DB_FILE)
}

export const id = (prefix: string) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`
export const now = () => new Date().toISOString()

/** 去掉 owner、本地路径等仅服务端可见的字段 */
export function strip(o: any): any {
  if (!o) return o
  const { owner, path: _p, idemKey, subtitlePaths, platformMeta, ...rest } = o
  return rest
}
