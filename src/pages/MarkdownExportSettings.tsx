import { useEffect, useState } from 'react'
import { api } from '../lib/api'

const endpoint = '/api/settings/markdown-export'

export function MarkdownExportSettings() {
  const [directory, setDirectory] = useState('')
  const [saved, setSaved] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>()

  useEffect(() => {
    api<{ directory: string }>(endpoint)
      .then(result => {
        setDirectory(result.directory)
        setSaved(result.directory)
      })
      .catch(error => setFeedback({ message: error.message, error: true }))
  }, [])

  return (
    <form className="panel space-y-3 p-5" onSubmit={async event => {
      event.preventDefault()
      setSaving(true)
      setFeedback(undefined)
      try {
        const result = await api<{ directory: string }>(endpoint, { method: 'PUT', json: { directory } })
        setDirectory(result.directory)
        setSaved(result.directory)
        setFeedback({ message: result.directory ? '已保存导出目录' : '已恢复为浏览器下载' })
      } catch (error) {
        setFeedback({ message: (error as Error).message, error: true })
      } finally {
        setSaving(false)
      }
    }}>
      <label className="block text-sm font-medium" htmlFor="markdown-export-directory">Markdown 导出目录</label>
      <div className="flex flex-wrap items-center gap-3">
        <input id="markdown-export-directory" className="field min-w-48 flex-1" type="text"
          value={directory} onChange={event => { setDirectory(event.target.value); setFeedback(undefined) }}
          placeholder="例如 ~/Documents/视频笔记" disabled={saved === undefined || saving}
          aria-describedby="markdown-export-help" />
        <button type="submit" className="btn btn-primary" disabled={saved === undefined || saving || directory === saved}>
          {saving ? '保存中…' : '保存目录'}
        </button>
      </div>
      <p id="markdown-export-help" className="text-xs text-ink-3">粘贴本机已有文件夹的路径。清空并保存后，Markdown 通过浏览器下载。</p>
      {feedback && <p role="status" className={feedback.error ? 'text-sm text-bad' : 'text-sm text-ink-2'}>{feedback.message}</p>}
    </form>
  )
}
