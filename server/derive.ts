// 基于同一份带时轴原文的衍生内容：字幕翻译、思维导图、视频转图文（需求文档第二阶段）
import { generateJson, maxCharsFor } from './llm.ts'
import { MediaError } from './media.ts'
import { LANG_NAME, fmt, renderSegs } from './summary.ts'
import type { ArticleStyle, MindNode, Segment, Summary } from '../shared/types.ts'

const langName = (l: string) => LANG_NAME[l] || l
const label = (r: { provider: string; model: string }) => `${r.provider} · ${r.model}`

// ---------- 字幕翻译 ----------
const TRANSLATE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: {
    items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['i', 'text'], properties: { i: { type: 'integer' }, text: { type: 'string' } } } },
  },
} as const

/** 按批翻译，返回段编号 → 译文；进度按已完成批次计算（真实进度） */
export async function translateSegments(segs: Segment[], lang: string, opts: { signal?: AbortSignal; provider?: string | null; onProgress?: (p: number) => void }) {
  const budget = Math.min(6000, Math.floor(maxCharsFor(opts.provider) / 3))
  const batches: Segment[][] = []
  let cur: Segment[] = [], size = 0
  for (const s of segs) {
    if (size + s.text.length > budget && cur.length) { batches.push(cur); cur = []; size = 0 }
    cur.push(s); size += s.text.length + 8
  }
  if (cur.length) batches.push(cur)
  const texts: Record<number, string> = {}
  let model = ''
  const system = `你是专业字幕译者。把每条字幕翻译成${langName(lang)}，保持口语自然、简洁，不要合并或拆分条目，不要添加解释。按输入的编号 i 原样返回。`
  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b]
    const r = await generateJson<{ items: { i: number; text: string }[] }>(system, batch.map(s => `${s.i}\t${s.text}`).join('\n'), TRANSLATE_SCHEMA, opts)
    model = label(r)
    const ids = new Set(batch.map(s => s.i))
    for (const it of r.data.items || []) if (ids.has(it.i) && typeof it.text === 'string') texts[it.i] = it.text.trim()
    opts.onProgress?.((b + 1) / batches.length)
  }
  const missing = segs.filter(s => !texts[s.i]).length
  if (missing > segs.length * 0.2) throw new MediaError('MODEL_BAD_OUTPUT', `译文缺失 ${missing} 条`, '可重试')
  return { texts, model }
}

// ---------- 原文输入：超长时改用已有总结作为素材 ----------
function sourceText(segs: Segment[], summary: Summary | undefined, provider?: string | null) {
  const full = renderSegs(segs)
  if (full.length <= maxCharsFor(provider)) return full
  if (!summary) throw new MediaError('TOO_LONG', '内容较长，超出当前模型单次可处理的长度', '请先生成「总结」，再用总结生成；或在设置中换用上下文更长的模型')
  const byId = new Map(segs.map(s => [s.i, s]))
  return [
    `概览：${summary.overview}`,
    '要点：', ...summary.keyPoints.map(k => `- ${k.text}（段 ${k.segIds.join(',')}）`),
    '章节：', ...summary.chapters.map(c => `[#${c.segIds[0] ?? ''} ${fmt(c.start)}] ${c.title}：${c.body}`),
    '部分原文：', ...summary.chapters.flatMap(c => c.segIds.slice(0, 3).map(i => byId.get(i)).filter(Boolean).map(s => `[#${s!.i} ${fmt(s!.start)}] ${s!.text}`)),
  ].join('\n')
}

// ---------- 思维导图（固定三层，避免递归 schema） ----------
const leaf = { type: 'object', additionalProperties: false, required: ['title', 'segIds'], properties: { title: { type: 'string' }, segIds: { type: 'array', items: { type: 'integer' } } } }
const MINDMAP_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['title', 'branches'],
  properties: {
    title: { type: 'string', description: '中心主题' },
    branches: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'segIds', 'children'],
        properties: {
          title: { type: 'string' }, segIds: { type: 'array', items: { type: 'integer' } },
          children: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'segIds', 'children'], properties: { title: { type: 'string' }, segIds: { type: 'array', items: { type: 'integer' } }, children: { type: 'array', items: leaf } } } },
        },
      },
    },
  },
} as const

export async function buildMindMap(segs: Segment[], summary: Summary | undefined, lang: string, opts: { signal?: AbortSignal; provider?: string | null }) {
  const system = `你把音视频内容整理成思维导图。只依据给定原文，不编造。输出语言：${langName(lang)}。
结构：一个中心主题；3~7 个一级分支；每个分支 2~5 个子节点，必要时再细分一层（最多三层）。节点标题简短（不超过 20 字），并在 segIds 中给出依据的字幕段编号（# 后的数字）。`
  const r = await generateJson<{ title: string; branches: any[] }>(system, `原文（格式：[#编号 时间] 文本）：\n\n${sourceText(segs, summary, opts.provider)}`, MINDMAP_SCHEMA, opts)
  const byId = new Map(segs.map(s => [s.i, s]))
  const norm = (n: any, depth: number): MindNode | null => {
    const title = String(n?.title || '').trim()
    if (!title) return null
    const segIds = [...new Set((Array.isArray(n.segIds) ? n.segIds : []).filter((x: any) => byId.has(x)))].sort((a: any, b: any) => a - b) as number[]
    const children = depth < 3 ? (n.children || []).map((c: any) => norm(c, depth + 1)).filter(Boolean) as MindNode[] : []
    const start = segIds.length ? byId.get(segIds[0])!.start : children.find(c => c.start != null)?.start ?? null
    return { title: title.slice(0, 60), segIds, start, children }
  }
  const root: MindNode = { title: String(r.data.title || '主题').slice(0, 60), segIds: [], start: null, children: (r.data.branches || []).map(b => norm(b, 1)).filter(Boolean) as MindNode[] }
  if (!root.children.length) throw new MediaError('MODEL_BAD_OUTPUT', '思维导图结构为空', '可重试')
  root.children.sort((a, b) => (a.start ?? 1e15) - (b.start ?? 1e15))
  return { root, model: label(r) }
}

// ---------- 视频转图文 ----------
const ARTICLE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['title', 'intro', 'sections'],
  properties: {
    title: { type: 'string' },
    intro: { type: 'string' },
    sections: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['heading', 'paragraphs', 'bullets', 'shotSeg'],
        properties: {
          heading: { type: 'string' },
          paragraphs: { type: 'array', items: { type: 'string' } },
          bullets: { type: 'array', items: { type: 'string' }, description: '可选的要点列表，没有则为空数组' },
          shotSeg: { type: 'integer', description: '最适合配图的字幕段编号；不需要配图时为 -1' },
        },
      },
    },
  },
} as const

const STYLE_PROMPT: Record<ArticleStyle, string> = {
  article: '结构清晰的图文文章：引言、若干小节、结语，语言书面、流畅。',
  blog: '个人博客风格：第一人称叙述、轻松自然，适当加入感受与思考。',
  notes: '学习笔记：提炼概念、步骤与结论，多用要点列表，便于复习。',
  xhs: '小红书风格：标题吸睛，短段落，口语化，适量使用表情符号，结尾给出总结与话题标签。',
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export async function buildArticle(segs: Segment[], summary: Summary | undefined, materialId: string, lang: string, style: ArticleStyle, withShots: boolean, opts: { signal?: AbortSignal; provider?: string | null }) {
  const system = `你把音视频内容改写成${STYLE_PROMPT[style]}
只依据给定原文，不编造事实、数字或人名。输出语言：${langName(lang)}。
3~8 个小节；每节 1~4 段正文。${withShots ? '为适合配图的小节在 shotSeg 填入对应画面的字幕段编号（# 后的数字），其余填 -1。' : 'shotSeg 一律填 -1。'}`
  const r = await generateJson<{ title: string; intro: string; sections: { heading: string; paragraphs: string[]; bullets: string[]; shotSeg: number }[] }>(
    system, `原文（格式：[#编号 时间] 文本）：\n\n${sourceText(segs, summary, opts.provider)}`, ARTICLE_SCHEMA, opts)
  const byId = new Map(segs.map(s => [s.i, s]))
  const d = r.data
  if (!d.sections?.length) throw new MediaError('MODEL_BAD_OUTPUT', '文章结构为空', '可重试')
  // 由服务端拼装 HTML：所有文本都转义，截图只引用本站帧接口
  let html = `<p>${esc(d.intro || '')}</p>`
  for (const s of d.sections) {
    html += `<h2>${esc(s.heading || '')}</h2>`
    const seg = withShots && s.shotSeg >= 0 ? byId.get(s.shotSeg) : undefined
    if (seg) {
      const t = Math.max(0, seg.start / 1000 + 0.5)
      html += `<figure><img src="/api/materials/${materialId}/frame?t=${t.toFixed(1)}" alt="${esc(s.heading || '视频截图')}"><figcaption>${fmt(seg.start)} · ${esc(s.heading || '')}</figcaption></figure>`
    }
    for (const p of s.paragraphs || []) if (p.trim()) html += `<p>${esc(p)}</p>`
    if (s.bullets?.length) html += `<ul>${s.bullets.filter(b => b.trim()).map(b => `<li>${esc(b)}</li>`).join('')}</ul>`
  }
  return { title: String(d.title || '').trim() || '视频图文', html, model: label(r) }
}
