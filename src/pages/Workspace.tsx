import { Link, useSearchParams } from 'react-router-dom'
import { motion } from 'motion/react'
import { usePoll } from '../lib/api'
import { fmtAgo, fmtTime, PLATFORM_LABEL } from '../lib/format'
import { SmartInput } from '../ui/SmartInput'
import { Empty, Section } from '../ui/bits'
import type { Material } from '../../shared/types'
import type { ToolRoute } from '../ui/tools'

type MatRow = Material & { taskCount: number }

export function MaterialThumb({ m, className = 'h-14 w-20' }: { m: Pick<Material, 'thumbnail' | 'mediaKind' | 'platform'>; className?: string }) {
  if (m.thumbnail) return <img src={m.thumbnail} alt="" referrerPolicy="no-referrer" className={`${className} shrink-0 rounded-xl object-cover`} />
  return (
    <div className={`${className} grid shrink-0 place-items-center rounded-xl bg-gradient-to-br ${m.mediaKind === 'audio' ? 'from-sakura/50 to-dream/40' : 'from-glacier/50 to-dream/40'}`}>
      <svg viewBox="0 0 24 24" className="h-5 w-5 text-white" fill="currentColor">{m.mediaKind === 'audio' ? <path d="M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3Zm10-2a3 3 0 1 1-3-3 3 3 0 0 1 3 3Z" stroke="white" strokeWidth="1.5" fill="none" /> : <path d="M8 5v14l11-7z" />}</svg>
    </div>
  )
}

export function RecentMaterials({ limit, tool }: { limit?: number; tool?: ToolRoute }) {
  const { data } = usePoll<MatRow[]>('/api/materials')
  const list = (data || []).slice(0, limit)
  if (!list.length) return null
  const sub = tool === 'music' ? 'download' : tool
  return (
    <Section title="最近素材" sub="素材在工作区保留一个条目，可以直接继续处理" right={<Link to="/workspace" className="text-sm text-ink-2 hover:text-ink">查看全部 →</Link>}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((m, i) => (
          <motion.div key={m.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
            <Link to={`/m/${m.id}${sub ? '/' + sub : ''}`} className="panel flex items-center gap-3 p-3 transition-all duration-500 [transition-timing-function:var(--ease-spring)] hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]">
              <MaterialThumb m={m} />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{m.title}</div>
                <div className="mt-0.5 text-xs text-ink-3">{PLATFORM_LABEL[m.platform]} · {fmtTime(m.durationSec)} · {fmtAgo(m.updatedAt)}</div>
              </div>
            </Link>
          </motion.div>
        ))}
      </div>
    </Section>
  )
}

export default function Workspace() {
  const { data: all, loading } = usePoll<MatRow[]>('/api/materials')
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') || '').trim().toLowerCase()
  const data = all && q ? all.filter(m => m.title.toLowerCase().includes(q) || m.input.toLowerCase().includes(q)) : all
  return (
    <div className="mx-auto max-w-[1100px] px-5 pb-24 pt-32 md:px-8">
      <h1 className="text-glow text-[34px] font-bold tracking-tight text-white">AI 工作台</h1>
      <p className="mt-2 text-white/90">粘贴一次链接或上传一次文件，就能对同一素材执行下载、总结或转格式。</p>
      <div className="mt-8"><SmartInput /></div>
      <div className="mt-12">
        <Section title="我的素材" sub={data ? (q ? `「${params.get('q')}」的搜索结果：${data.length} 个` : `${data.length} 个素材`) : undefined} right={<input className="field !h-9 !w-56 !rounded-full" placeholder="搜索素材标题或链接" defaultValue={params.get('q') || ''} onChange={e => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })} />}>
          {loading && !data ? <div className="h-24 animate-pulse rounded-3xl bg-white/[.06]" /> : !data?.length ? (
            <Empty title={q ? "没有找到匹配的素材" : "还没有素材"}>粘贴抖音、YouTube、Bilibili 链接或音视频直链，或者直接把文件拖到上方输入框。</Empty>
          ) : (
            <div className="panel divide-y divide-ink/5 overflow-hidden">
              {data.map(m => (
                <Link key={m.id} to={`/m/${m.id}`} className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-white/[.12]">
                  <MaterialThumb m={m} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{m.title}</div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-3">
                      <span>{PLATFORM_LABEL[m.platform]}</span><span>{m.mediaKind === 'audio' ? '音频' : '视频'}</span><span>{fmtTime(m.durationSec)}</span>
                      {m.height ? <span>{m.width}×{m.height}</span> : null}<span>{m.taskCount} 个任务</span>
                    </div>
                  </div>
                  <span className="hidden text-xs text-ink-3 sm:block">{fmtAgo(m.updatedAt)}</span>
                </Link>
              ))}
            </div>
          )}
        </Section>
      </div>
    </div>
  )
}
