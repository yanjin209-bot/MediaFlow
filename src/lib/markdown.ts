// 图文编辑器内容 → Markdown（导出用）
import { markdownFilename } from '../../shared/markdown-export'
import { api, ApiError } from './api'
import { saveText } from './format'

export async function exportMarkdown(title: string, markdown: string) {
  try {
    const result = await api<{ saved: false } | { saved: true; name: string }>('/api/exports/markdown', {
      method: 'POST', json: { title, markdown },
    })
    if (result.saved) return `已保存到导出文件夹：${result.name}`
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'LOCAL_ONLY') throw error
  }
  saveText(markdownFilename(title), markdown, 'text/markdown;charset=utf-8')
  return '已发起 Markdown 下载'
}
import DOMPurify from 'dompurify'

/** 只保留图文需要的标签与属性；图片只允许本站帧截图或 data URL */
export function sanitize(html: string) {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'blockquote', 'code', 'pre', 'a', 'img', 'figure', 'figcaption', 'span', 'div', 'mark'],
    ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'target', 'rel'],
    ALLOWED_URI_REGEXP: /^(?:https?:|\/api\/materials\/|data:image\/)/i,
  })
}

export function htmlToMarkdown(html: string, origin = location.origin): string {
  const root = document.createElement('div')
  root.innerHTML = sanitize(html)
  const inline = (n: Node): string => {
    if (n.nodeType === Node.TEXT_NODE) return (n.textContent || '').replace(/\s+/g, ' ')
    if (!(n instanceof HTMLElement)) return ''
    const c = [...n.childNodes].map(inline).join('')
    switch (n.tagName) {
      case 'STRONG': case 'B': return c.trim() ? `**${c.trim()}**` : ''
      case 'EM': case 'I': return c.trim() ? `*${c.trim()}*` : ''
      case 'S': case 'STRIKE': case 'DEL': return c.trim() ? `~~${c.trim()}~~` : ''
      case 'CODE': return '`' + c + '`'
      case 'A': return `[${c}](${n.getAttribute('href') || ''})`
      case 'BR': return '  \n'
      case 'IMG': { const src = n.getAttribute('src') || ''; return `![${n.getAttribute('alt') || ''}](${src.startsWith('/') ? origin + src : src})` }
      default: return c
    }
  }
  const block = (n: Node, depth = 0): string => {
    if (n.nodeType === Node.TEXT_NODE) return (n.textContent || '').trim() ? (n.textContent || '').trim() + '\n\n' : ''
    if (!(n instanceof HTMLElement)) return ''
    switch (n.tagName) {
      case 'H1': return `# ${inline(n).trim()}\n\n`
      case 'H2': return `## ${inline(n).trim()}\n\n`
      case 'H3': return `### ${inline(n).trim()}\n\n`
      case 'H4': return `#### ${inline(n).trim()}\n\n`
      case 'P': { const t = inline(n).trim(); return t ? t + '\n\n' : '' }
      case 'BLOCKQUOTE': return inline(n).trim().split('\n').map(l => '> ' + l).join('\n') + '\n\n'
      case 'HR': return '---\n\n'
      case 'PRE': return '```\n' + (n.textContent || '') + '\n```\n\n'
      case 'UL': case 'OL': return [...n.children].map((li, k) => `${'  '.repeat(depth)}${n.tagName === 'OL' ? `${k + 1}.` : '-'} ${inline(li).trim()}`).join('\n') + '\n\n'
      case 'FIGURE': {
        const img = n.querySelector('img'), cap = n.querySelector('figcaption')
        return (img ? inline(img) + '\n' : '') + (cap ? `*${cap.textContent?.trim()}*\n` : '') + '\n'
      }
      case 'IMG': return inline(n) + '\n\n'
      default: return [...n.childNodes].map(c => block(c, depth)).join('')
    }
  }
  return [...root.childNodes].map(n => block(n)).join('').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

export const plainText = (html: string) => { const d = document.createElement('div'); d.innerHTML = sanitize(html); return d.innerText }
