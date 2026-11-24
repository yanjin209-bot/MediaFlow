import { useCallback, useEffect, useRef, useState } from 'react'
import type { Health, MaterialDetail, Material, Task, TaskType, Transcript, QAItem } from '../../shared/types'

export class ApiError extends Error {
  constructor(public code: string, message: string, public recover?: string, public status?: number) { super(message) }
}

export async function api<T = any>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init || {}
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...rest,
    headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(rest.headers || {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const e = data?.error
    throw new ApiError(e?.code || 'HTTP_' + res.status, e?.message || `请求失败（${res.status}）`, e?.recover, res.status)
  }
  return data as T
}

export type ExtHealth = Health & { presets: { mp3: number[]; m4a: number[] }; accept: { video: string[]; audio: string[] } }
export type TaskWithMaterial = Task & { material: (Pick<Material, 'id' | 'title' | 'platform' | 'mediaKind' | 'thumbnail' | 'durationSec'> & { container: string | null; hasFrame: boolean }) | null }
export type FileWithState = MaterialDetail["files"][number]

export const resolveInput = (input: string) => api<MaterialDetail & { reused: boolean }>('/api/materials/resolve', { method: 'POST', json: { input } })
export const createTask = (materialId: string, type: TaskType, params: Record<string, unknown>) =>
  api<{ task: Task; reused: boolean }>('/api/tasks', { method: 'POST', json: { materialId, type, params } })
export const cancelTask = (id: string) => api<Task>(`/api/tasks/${id}/cancel`, { method: 'POST' })
export const retryTask = (id: string) => api<Task>(`/api/tasks/${id}/retry`, { method: 'POST' })
export const deleteTask = (id: string) => api(`/api/tasks/${id}`, { method: 'DELETE' })
export const deleteMaterial = (id: string) => api(`/api/materials/${id}`, { method: 'DELETE' })
export const askQuestion = (id: string, question: string, transcriptId?: string, provider?: string) => api<QAItem>(`/api/materials/${id}/ask`, { method: 'POST', json: { question, transcriptId, provider } })
export const loadTrack = (id: string, trackId: string) => api<Transcript>(`/api/materials/${id}/transcripts`, { method: 'POST', json: { trackId } })
export const fileUrl = (id: string, inline = false) => `/api/files/${id}${inline ? '?inline=1' : ''}`

/** 上传文件：进度来自 XHR 真实字节数 */
export function uploadFile(url: string, file: File, onProgress: (p: number) => void) {
  const xhr = new XMLHttpRequest()
  const promise = new Promise<any>((resolve, reject) => {
    xhr.open('POST', url)
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total) }
    xhr.onload = () => {
      let data: any = null
      try { data = JSON.parse(xhr.responseText) } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data)
      else reject(new ApiError(data?.error?.code || 'UPLOAD_FAILED', data?.error?.message || `上传失败（${xhr.status}）`, data?.error?.recover, xhr.status))
    }
    xhr.onerror = () => reject(new ApiError('NETWORK', '网络错误，上传中断', '检查网络后重试'))
    xhr.onabort = () => reject(new ApiError('ABORTED', '已取消上传'))
    const fd = new FormData()
    fd.append('file', file)
    xhr.send(fd)
  })
  return { promise, abort: () => xhr.abort() }
}

/** 轻量数据钩子：有执行中任务时 1 秒轮询，否则 6 秒 */
export function usePoll<T>(path: string | null, isActive: (d: T) => boolean = () => false) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [loading, setLoading] = useState(!!path)
  const activeRef = useRef(isActive)
  activeRef.current = isActive
  const tick = useRef(0)
  const last = useRef<T | null>(null)
  const refresh = useCallback(async () => {
    if (!path) return
    const my = ++tick.current
    try {
      const d = await api<T>(path)
      if (my === tick.current) { last.current = d; setData(d); setError(null) }
    } catch (e) { if (my === tick.current) setError(e as ApiError) }
    finally { if (my === tick.current) setLoading(false) }
  }, [path])
  useEffect(() => {
    if (!path) return
    setLoading(true)
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    let lastFetch = 0
    // 每秒检查一次：有执行中任务时立即拉取，否则 6 秒（后台标签页 10 秒）拉取一次
    const loop = async () => {
      const active = last.current ? activeRef.current(last.current) : false
      const gap = document.hidden ? 10000 : active ? 1000 : 6000
      if (Date.now() - lastFetch >= gap) { lastFetch = Date.now(); await refresh() }
      if (!stop) timer = setTimeout(loop, 1000)
    }
    loop()
    return () => { stop = true; clearTimeout(timer) }
  }, [path, refresh])
  return { data, error, loading, refresh, setData }
}

let healthCache: ExtHealth | null = null
export function useHealth() {
  const [h, setH] = useState<ExtHealth | null>(healthCache)
  useEffect(() => { api<ExtHealth>('/api/health').then(d => { healthCache = d; setH(d) }).catch(() => {}) }, [])
  return h
}

export const isActiveTask = (t: Task) => t.status === 'queued' || t.status === 'running'

// ---------- 素材详情页：重命名、图文 ----------
export const renameMaterial = (id: string, title: string) => api(`/api/materials/${id}`, { method: 'PATCH', json: { title } })
export const saveArticle = (id: string, patch: { title?: string; html?: string }) => api<{ ok: boolean; updatedAt: string }>(`/api/articles/${id}`, { method: 'PUT', json: patch })
