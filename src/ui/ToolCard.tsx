import { useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, useMotionValue, useSpring, useTransform } from 'motion/react'
import { ModelView } from '../three/Views'
import { newInteract } from '../three/interaction'
import { usePrefs, reduceMotionOn } from '../lib/prefs'
import type { ToolDef } from './tools'

/** 参考设计的工具卡：3D 模型立于发光底座、浮出卡片顶部，下方为标题与简述 */
export function ToolCard({ tool, index, size = 'md' }: { tool: ToolDef; index: number; size?: 'md' | 'lg' }) {
  const nav = useNavigate()
  const prefs = usePrefs()
  const rm = reduceMotionOn(prefs)
  const ix = useRef(newInteract())
  const mx = useMotionValue(0), my = useMotionValue(0)
  const sx = useSpring(mx, { stiffness: 220, damping: 22 }), sy = useSpring(my, { stiffness: 220, damping: 22 })
  const rotX = useTransform(sy, v => (rm ? 0 : -v * 6))
  const rotY = useTransform(sx, v => (rm ? 0 : v * 7))
  const go = () => setTimeout(() => nav(`/tools/${tool.route}`), 170)

  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * 2 - 1
    const y = ((e.clientY - r.top) / r.height) * 2 - 1
    mx.set(x); my.set(y)
    ix.current.x = x; ix.current.y = y
  }
  const reset = () => { mx.set(0); my.set(0); Object.assign(ix.current, { x: 0, y: 0, hover: false, press: 0 }) }
  const lg = size === 'lg'

  return (
    <motion.article
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.7, delay: index * 0.06, ease: [0.22, 1, 0.36, 1] }}
      style={{ rotateX: rotX, rotateY: rotY, transformPerspective: 900 }}
      onPointerEnter={() => { ix.current.hover = true }}
      onPointerMove={onMove}
      onPointerLeave={reset}
      onPointerDown={() => { ix.current.press = 1 }}
      onPointerUp={() => { ix.current.press = 0 }}
      whileHover={{ y: -8 }}
      whileTap={{ scale: 0.97 }}
      onClick={go}
      className={`group relative cursor-pointer ${lg ? 'pt-36' : 'pt-24'}`}
      role="link"
      tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter') nav(`/tools/${tool.route}`) }}
      aria-label={tool.title}
    >
      {/* 卡片底板 */}
      <div className={`absolute inset-x-0 bottom-0 rounded-[26px] border border-white/90 bg-gradient-to-b from-white/[.10] to-white/[.04] shadow-[0_18px_50px_-22px_rgba(80,50,180,.55)] backdrop-blur-xl transition-[box-shadow,background] duration-500 group-hover:from-white/[.16] group-hover:to-white/[.08] group-hover:shadow-[0_26px_60px_-20px_rgba(110,70,230,.7)] ${lg ? 'top-20' : 'top-12'}`}>
        <div className="pointer-events-none absolute inset-0 rounded-[26px] opacity-0 ring-2 ring-[#B9A3FF] transition-opacity duration-500 group-hover:opacity-100" />
      </div>
      {/* 3D 模型（浮出卡片顶部） */}
      <ModelView kind={tool.model} ix={ix} className={`pointer-events-none absolute inset-x-0 top-0 ${lg ? 'h-60' : 'h-[150px]'}`} z={lg ? 6.4 : 6.6} shadow={false} />
      <div className={`relative px-4 pb-5 text-center ${lg ? 'pt-14' : 'pt-[60px]'}`}>
        <h3 className={`${lg ? 'text-xl' : 'text-[17px]'} font-bold tracking-tight text-ink`}>{tool.title}</h3>
        <div className="mt-1.5 flex items-end justify-center gap-1.5">
          <p className="text-[12px] leading-snug text-ink-3">{lg ? tool.desc : tool.short}</p>
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[#C9BCFF] transition-all duration-500 [transition-timing-function:var(--ease-spring)] group-hover:translate-x-0.5 group-hover:bg-[#7B6CFF] group-hover:text-white">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M5 12h14m-5-5 5 5-5 5" /></svg>
          </span>
        </div>
      </div>
    </motion.article>
  )
}
