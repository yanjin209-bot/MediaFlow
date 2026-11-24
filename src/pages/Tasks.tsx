import { useState } from 'react'
import { Link } from 'react-router-dom'
import { motion, AnimatePresence } from 'motion/react'
import { usePoll, cancelTask, retryTask, deleteTask, fileUrl, isActiveTask, type TaskWithMaterial } from '../lib/api'
import { fmtAgo, TASK_LABEL } from '../lib/format'
import { Empty, Progress, StatusPill, TaskGlyph, useToast } from '../ui/bits'

const FILTERS = [
  { key: 'all', label: '全部' }, { key: 'active', label: '进行中' }, { key: 'done', label: '已完成' }, { key: 'issue', label: '失败 / 部分完成' },
] as const

export default function Tasks() {
  const { data, refresh } = usePoll<TaskWithMaterial[]>('/api/tasks', l => l.some(isActiveTask))
  const [f, setF] = useState<(typeof FILTERS)[number]['key']>('all')
  const toast = useToast()
  const list = (data || []).filter(t => f === 'all' || (f === 'active' ? isActiveTask(t) : f === 'done' ? t.status === 'done' : t.status === 'failed' || t.status === 'partial' || t.status === 'canceled'))
  const counts = { active: data?.filter(isActiveTask).length || 0, done: data?.filter(t => t.status === 'done').length || 0 }
  const act = async (fn: () => Promise<any>, msg: string) => { try { await fn(); toast(msg, 'ok'); refresh() } catch (e: any) { toast(e.message, 'bad') } }

  return (
    <div className="mx-auto max-w-[1000px] px-5 pb-24 pt-32 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-glow text-[34px] font-bold tracking-tight text-white">任务中心</h1>
          <p className="mt-2 text-white/90">{counts.active} 个进行中 · {counts.done} 个已完成。刷新页面后状态从服务端恢复。</p>
        </div>
        <div className="seg">{FILTERS.map(x => <button key={x.key} data-on={f === x.key} onClick={() => setF(x.key)}>{x.label}</button>)}</div>
      </div>
      <div className="mt-8">
        {!data ? <div className="space-y-3">{[0, 1, 2].map(i => <div key={i} className="h-20 animate-pulse rounded-3xl bg-white/[.06]" />)}</div>
          : !list.length ? <Empty title={f === 'all' ? '还没有任务' : '没有符合条件的任务'}>在工作台导入素材后，下载、总结与转换任务会出现在这里。</Empty> : (
            <div className="panel divide-y divide-ink/5 overflow-hidden">
              <AnimatePresence initial={false}>
                {list.map(t => (
                  <motion.div key={t.id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} className="px-4 py-4 sm:px-5">
                    <div className="flex items-center gap-4">
                      <TaskGlyph type={t.type} className="h-11 w-11" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{TASK_LABEL[t.type]}</span>
                          <StatusPill task={t} />
                          {t.attempts > 1 && <span className="text-[11px] text-ink-3">第 {t.attempts} 次</span>}
                        </div>
                        <Link to={t.material ? `/m/${t.material.id}${t.type === 'summarize' ? '/summary' : ''}` : '#'} className="mt-0.5 block truncate text-sm text-ink-3 hover:text-ink">
                          {t.material?.title || '素材已删除'} · {fmtAgo(t.createdAt)}
                        </Link>
                        {(t.error || t.message) && <div className={`mt-1 truncate text-xs ${t.error ? 'text-red-300' : 'text-ink-3'}`}>{t.error ? `${t.error.message}${t.error.recover ? ' · ' + t.error.recover : ''}` : t.message}</div>}
                      </div>
                      <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                        {t.status === 'done' && t.outputFileIds.slice(0, 1).map(id => <a key={id} href={fileUrl(id)} className="btn btn-primary btn-sm">下载</a>)}
                        {t.status === 'done' && t.type === 'summarize' && t.material && <Link to={`/m/${t.material.id}/summary`} className="btn btn-primary btn-sm">查看</Link>}
                        {isActiveTask(t) && <button className="btn btn-ghost btn-sm" onClick={() => act(() => cancelTask(t.id), '已取消')}>取消</button>}
                        {(t.status === 'failed' || t.status === 'canceled' || t.status === 'partial') && <button className="btn btn-ghost btn-sm" onClick={() => act(() => retryTask(t.id), t.status === 'partial' ? '仅重试摘要' : '已重新提交')}>{t.status === 'partial' ? '仅重试摘要' : '重试'}</button>}
                        {!isActiveTask(t) && <button className="btn btn-ghost btn-sm" onClick={() => { if (confirm('删除该任务及其产物？')) act(() => deleteTask(t.id), '已删除') }}>删除</button>}
                      </div>
                    </div>
                    {isActiveTask(t) && <Progress value={t.progress} status={t.status} className="ml-15 mt-3" />}
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
      </div>
    </div>
  )
}
