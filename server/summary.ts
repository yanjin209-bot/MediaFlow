// 结构化总结与素材问答（需求文档第 1 节 ③、FR-05、第二阶段问答）
import { generateJson, maxCharsFor } from './llm.ts'
import { MediaError } from './media.ts'
import type { Chapter, KeyPoint, Segment } from '../shared/types.ts'
export const LANG_NAME: Record<string, string> = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English', ja: '日本語', ko: '한국어' }

export const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60
  return (h ? `${h}:` : '') + `${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
}

export const renderSegs = (segs: Segment[]) => segs.map(s => `[#${s.i} ${fmt(s.start)}] ${s.text}`).join('\n')

const SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['overview', 'keyPoints', 'chapters', 'coverageNote'],
  properties: {
    overview: { type: 'string', description: '一段概览：这段内容讲了什么' },
    keyPoints: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['text', 'segIds'],
        properties: { text: { type: 'string' }, segIds: { type: 'array', items: { type: 'integer' }, description: '支撑该要点的字幕段编号（#后数字）' } },
      },
    },
    chapters: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'body', 'startSeg', 'segIds'],
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
          startSeg: { type: 'integer', description: '章节起始字幕段编号' },
          segIds: { type: 'array', items: { type: 'integer' } },
        },
      },
    },
    coverageNote: { type: 'string', description: '原文信息不足或覆盖缺失时的说明；无则为空字符串' },
  },
} as const

const QA_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['answer', 'segIds', 'insufficient'],
  properties: {
    answer: { type: 'string' },
    segIds: { type: 'array', items: { type: 'integer' } },
    insufficient: { type: 'boolean', description: '素材内容不足以回答时为 true' },
  },
} as const

async function callJson<T>(system: string, user: string, schema: object, signal?: AbortSignal, provider?: string | null) {
  const r = await generateJson<T>(system, user, schema, { signal, provider })
  return { data: r.data, model: `${r.provider} · ${r.model}` }
}


export interface SummaryResult { overview: string; keyPoints: KeyPoint[]; chapters: Chapter[]; coverageNote?: string; droppedPoints: number; model: string }

export async function summarize(segs: Segment[], targetLang: string, totalMs: number | null, signal?: AbortSignal, provider?: string | null): Promise<SummaryResult> {
  const MAX_CHARS_PER_CALL = maxCharsFor(provider)
  const langName = LANG_NAME[targetLang] || targetLang
  const system = `你是严谨的音视频内容编辑。只依据用户提供的带编号字幕段写作，不得编造字幕中没有的事实、数字或人名。
输出语言：${langName}。
要求：
- overview：一段话说明内容讲了什么。
- keyPoints：提炼关键结论，每条必须在 segIds 中列出至少一个能直接支撑它的字幕段编号。
- chapters：按时间顺序划分章节（长内容 4~12 章，短内容 2~5 章），startSeg 为章节开始的字幕段编号，body 用 2~4 句概括该章。
- 字幕信息明显不足（过短、噪音多、覆盖缺失）时可以写得更短，并在 coverageNote 说明；否则 coverageNote 为空字符串。`
  const total = renderSegs(segs)
  let data: any, model = ''
  if (total.length <= MAX_CHARS_PER_CALL) {
    const r = await callJson<any>(system, `以下是字幕全文（格式：[#编号 时间] 文本）：\n\n${total}`, SUMMARY_SCHEMA, signal, provider)
    data = r.data; model = r.model
  } else {
    // 长转写：按时间分块，先逐块提取重点，再汇总、去重、重排
    const chunks: Segment[][] = []
    let cur: Segment[] = [], size = 0
    for (const s of segs) {
      const len = s.text.length + 20
      if (size + len > MAX_CHARS_PER_CALL && cur.length) { chunks.push(cur); cur = []; size = 0 }
      cur.push(s); size += len
    }
    if (cur.length) chunks.push(cur)
    const partials: any[] = []
    for (const c of chunks) {
      const r = await callJson<any>(system, `这是长内容的一部分（字幕段 #${c[0].i}~#${c[c.length - 1].i}）。请只针对这一部分输出：\n\n${renderSegs(c)}`, SUMMARY_SCHEMA, signal, provider)
      partials.push(r.data); model = r.model
    }
    const merged = partials.map((p, k) => `## 第 ${k + 1} 部分\n概览：${p.overview}\n要点：\n${p.keyPoints.map((x: any) => `- ${x.text} (segIds: ${x.segIds.join(',')})`).join('\n')}\n章节：\n${p.chapters.map((x: any) => `- [startSeg ${x.startSeg}] ${x.title}：${x.body} (segIds: ${x.segIds.join(',')})`).join('\n')}`).join('\n\n')
    const r = await callJson<any>(system + '\n现在你收到的是各部分的初步结果，请汇总为整体结果：合并重复要点、保留原有 segIds、章节按时间重排。', merged, SUMMARY_SCHEMA, signal, provider)
    data = r.data; model = r.model
  }
  return validate(data, segs, totalMs, model)
}

/** 服务端校验：引用段必须存在；章节时间由字幕段计算并保证顺序（AC-06） */
function validate(data: any, segs: Segment[], totalMs: number | null, model: string): SummaryResult {
  const byId = new Map(segs.map(s => [s.i, s]))
  const validIds = (ids: any) => [...new Set((Array.isArray(ids) ? ids : []).filter((x: any) => Number.isInteger(x) && byId.has(x)))].sort((a, b) => a - b) as number[]
  let dropped = 0
  const keyPoints: KeyPoint[] = []
  for (const k of data.keyPoints || []) {
    const ids = validIds(k.segIds)
    if (!ids.length || !String(k.text || '').trim()) { dropped++; continue }
    keyPoints.push({ text: String(k.text).trim(), segIds: ids })
  }
  const rawCh = (data.chapters || [])
    .map((c: any) => ({ ...c, segIds: validIds(c.segIds), startSeg: byId.has(c.startSeg) ? c.startSeg : validIds(c.segIds)[0] }))
    .filter((c: any) => c.startSeg !== undefined && String(c.title || '').trim())
    .sort((a: any, b: any) => a.startSeg - b.startSeg)
  const endMs = totalMs ?? segs[segs.length - 1]?.end ?? 0
  const chapters: Chapter[] = rawCh
    .filter((c: any, i: number, arr: any[]) => i === 0 || c.startSeg !== arr[i - 1].startSeg)
    .map((c: any, i: number, arr: any[]) => {
      const start = byId.get(c.startSeg)!.start
      const next = arr[i + 1]
      const end = next ? byId.get(next.startSeg)!.start : Math.max(endMs, start)
      return { start, end, title: String(c.title).trim(), body: String(c.body || '').trim(), segIds: c.segIds.length ? c.segIds : [c.startSeg] }
    })
  if (!String(data.overview || '').trim() || (!chapters.length && !keyPoints.length)) {
    throw new MediaError('MODEL_BAD_OUTPUT', '生成结果未通过结构校验（缺少概览或章节）', '可仅重试摘要')
  }
  let coverageNote = String(data.coverageNote || '').trim() || undefined
  if (dropped) coverageNote = [coverageNote, `${dropped} 条要点无法定位到字幕依据，已移除。`].filter(Boolean).join(' ')
  return { overview: String(data.overview).trim(), keyPoints, chapters, coverageNote, droppedPoints: dropped, model }
}

export async function ask(segs: Segment[], question: string, signal?: AbortSignal, provider?: string | null) {
  const system = `你根据一段音视频的字幕回答用户问题。只能依据字幕内容作答，并在 segIds 中给出依据的字幕段编号。
如果字幕中没有足够依据，insufficient 设为 true，并在 answer 中明确说明素材没有涉及，不要猜测。使用与问题相同的语言作答。`
  const text = renderSegs(segs)
  if (text.length > maxCharsFor(provider)) throw new MediaError('TOO_LONG', '字幕超出当前模型单次可处理的长度', '可在设置中换用上下文更长的模型')
  const { data } = await callJson<{ answer: string; segIds: number[]; insufficient: boolean }>(system, `字幕：\n${text}\n\n问题：${question}`, QA_SCHEMA, signal, provider)
  const ids = new Set(segs.map(s => s.i))
  return { answer: data.answer, segIds: (data.segIds || []).filter(i => ids.has(i)), insufficient: !!data.insufficient }
}
