import { NavLink, Link, useLocation } from 'react-router-dom'
import { motion, AnimatePresence } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { spring } from './bits'
import { usePoll, useHealth, isActiveTask, type TaskWithMaterial } from '../lib/api'

/** 声波形 Logo */
export function Logo({ dark: _dark = false }: { dark?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label="MediaFlow 工作台">
      <svg viewBox="0 0 40 32" className="h-7 w-9" aria-hidden>
        <defs><linearGradient id="lg-wave" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#8FB8FF" /><stop offset=".5" stopColor="#A78BFA" /><stop offset="1" stopColor="#C8A2FF" /></linearGradient></defs>
        {[[2, 12, 8], [8, 7, 18], [14, 2, 28], [20, 6, 20], [26, 10, 12], [32, 4, 24]].map(([x, y, h], i) => <rect key={i} x={x} y={y} width="4" height={h} rx="2" fill="url(#lg-wave)" />)}
      </svg>
      <span className="text-[20px] font-bold tracking-tight text-white">MediaFlow</span>
    </Link>
  )
}

const I = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  summary: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
  download: <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14" />,
  convert: <path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5" />,
  music: <><path d="M9 18V5l11-2v13" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></>,
  extract: <path d="M5 10v4M9 6v12M13 9v6M17 4v16M21 10v4" />,
  subtitle: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M7 11h4M13 11h4M7 15h8" /></>,
  library: <path d="M4 5h4v14H4zM10 5h4v14h-4zM16.5 5.5l3.5-.8 3 13.6-3.5.8z" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>,
  guide: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" /></>,
}
const Icon = ({ d }: { d: ReactNode }) => <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>

const SIDE: ({ to: string; label: string; icon: ReactNode; end?: boolean } | 'sep')[] = [
  { to: '/', label: '工作台', icon: I.home, end: true },
  { to: '/tools/summary', label: '视频总结', icon: I.summary },
  { to: '/tools/download', label: '视频下载', icon: I.download },
  { to: '/tools/convert', label: '格式转换', icon: I.convert },
  { to: '/tools/music', label: '音乐下载', icon: I.music },
  { to: '/tools/extract', label: '音频提取', icon: I.extract },
  { to: '/tools/subtitle', label: '字幕生成', icon: I.subtitle },
  'sep',
  { to: '/workspace', label: '我的素材', icon: I.library },
  { to: '/tasks', label: '最近任务', icon: I.clock },
  { to: '/settings', label: '设置', icon: I.gear },
]

/** 素材详情页按当前工具高亮侧栏 */
function useSideMatch() {
  const loc = useLocation()
  const m = /^\/m\/[^/]+\/?(\w+)?/.exec(loc.pathname)
  if (!m) return null
  const tool = m[1] || ''
  return ({ summary: '/tools/summary', download: '/tools/download', convert: '/tools/convert', extract: '/tools/extract', subtitle: '/tools/subtitle', watermark: '/tools/download' } as Record<string, string>)[tool] || '/workspace'
}

function SideItems({ onNavigate }: { onNavigate?: () => void }) {
  const forced = useSideMatch()
  return (
    <>
      {SIDE.map((it, i) => it === 'sep' ? <div key={i} className="mx-3 my-1.5 h-px bg-white/10" /> : (
        <NavLink key={it.to} to={it.to} end={it.end} onClick={onNavigate} className="relative block">
          {({ isActive }) => {
            const on = forced ? forced === it.to : isActive
            return (
              <span className={`relative flex items-center gap-2 rounded-xl px-2.5 py-2 text-[13.5px] transition-colors duration-300 ${on ? 'font-semibold text-white' : 'text-ink-2 hover:bg-white/[.05] hover:text-white'}`}>
                {on && <motion.span layoutId="side-pill" transition={spring} className="absolute inset-0 rounded-xl border border-white/15 bg-gradient-to-r from-[#8B7BFF]/45 via-[#7A6CF0]/30 to-white/[.06] shadow-[inset_0_1px_0_rgba(255,255,255,.18),0_10px_30px_-12px_rgba(120,100,255,.8)]" />}
                <span className="relative"><Icon d={it.icon} /></span>
                <span className="relative">{it.label}</span>
              </span>
            )
          }}
        </NavLink>
      ))}
    </>
  )
}

export function Sidebar() {
  return (
    <aside className="glass fixed bottom-4 left-4 top-[84px] z-40 hidden w-[168px] flex-col rounded-[22px] p-1.5 lg:flex">
      <nav className="scroll-thin flex-1 overflow-y-auto" aria-label="功能导航"><SideItems /></nav>
      <div className="mt-1.5 rounded-xl bg-white/[.05] px-2 py-1.5 text-[10.5px] leading-relaxed text-ink-3">一次导入，下载、总结、转换共享同一份素材。</div>
    </aside>
  )
}

const TOP = [{ to: '/', label: '工作台', end: true }, { to: '/tasks', label: '任务中心' }, { to: '/guide', label: '使用指南' }]

export function TopBar() {
  const [open, setOpen] = useState(false)
  const loc = useLocation()
  useEffect(() => setOpen(false), [loc.pathname])
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const f = () => setScrolled(scrollY > 8)
    f(); addEventListener('scroll', f, { passive: true })
    return () => removeEventListener('scroll', f)
  }, [])
  const health = useHealth()
  const { data: tasks } = usePoll<TaskWithMaterial[]>('/api/tasks', l => l.some(isActiveTask))
  const active = tasks?.filter(isActiveTask).length || 0
  return (
    <header className="fixed inset-x-0 top-0 z-50">
      <div className={`absolute inset-0 -z-10 border-b transition-all duration-500 ${scrolled ? 'border-white/[.06] bg-[#0E1236]/55 backdrop-blur-2xl' : 'border-transparent'}`} />
      <div className="flex h-[76px] items-center gap-6 px-5 lg:px-8">
        <Logo />
        <span className="hidden h-6 w-px bg-white/15 md:block" />
        <nav className="hidden items-center gap-1 md:flex">
          {TOP.map(t => (
            <NavLink key={t.to} to={t.to} end={t.end} className="relative rounded-full px-5 py-2 text-[15px]">
              {({ isActive }) => (
                <>
                  {isActive && <motion.span layoutId="top-pill" transition={spring} className="absolute inset-0 rounded-full border border-white/12 bg-white/[.09] shadow-[inset_0_1px_0_rgba(255,255,255,.12)]" />}
                  <span className={`relative ${isActive ? 'font-semibold text-white' : 'text-ink-2 transition-colors hover:text-white'}`}>
                    {t.label}{t.to === '/tasks' && active > 0 && <span className="ml-1.5 inline-grid h-5 min-w-5 place-items-center rounded-full bg-[#7B6CFF] px-1.5 text-[11px] font-bold text-white">{active}</span>}
                  </span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2.5">
          <Link to="/settings" className="glass hidden h-11 items-center gap-2 rounded-full px-4 text-sm text-ink-2 transition hover:text-white sm:flex" title="AI 模型设置">
            <span className={`h-2 w-2 rounded-full ${health?.llmReady ? 'bg-ok shadow-[0_0_10px_rgba(52,211,153,.8)]' : 'bg-white/30'}`} />
            <span className="max-w-[200px] truncate">{health ? (health.llmReady ? health.llmLabel : '配置 AI 模型') : 'AI 模型'}</span>
          </Link>
          <Link to="/settings" className="glass grid h-11 w-11 place-items-center rounded-full text-ink-2 transition hover:text-white" aria-label="设置">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>
          </Link>
          <button className="glass grid h-11 w-11 place-items-center rounded-full text-white lg:hidden" onClick={() => setOpen(o => !o)} aria-label="菜单" aria-expanded={open}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round"><path d={open ? 'M6 6l12 12M18 6 6 18' : 'M4 7h16M4 12h16M4 17h16'} /></svg>
          </button>
        </div>
      </div>
      <AnimatePresence>
        {open && (
          <motion.nav initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="glass mx-4 rounded-3xl p-2 lg:hidden" aria-label="功能导航">
            <SideItems onNavigate={() => setOpen(false)} />
            <NavLink to="/guide" className="flex items-center gap-3 rounded-2xl px-4 py-3 text-[15px] text-ink-2"><Icon d={I.guide} />使用指南</NavLink>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  )
}
