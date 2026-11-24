import { useSyncExternalStore } from 'react'

export type Quality = 'auto' | 'high' | 'low' | 'off'
export interface Prefs { reduceMotion: 'system' | 'on' | 'off'; quality: Quality; summaryLang: string }

const KEY = 'mediaflow.prefs'
const defaults: Prefs = { reduceMotion: 'system', quality: 'auto', summaryLang: 'zh-CN' }

function read(): Prefs {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return defaults }
}
let state = read()
const subs = new Set<() => void>()
const mq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null
mq?.addEventListener?.('change', () => { apply(); subs.forEach(f => f()) })

export function setPrefs(p: Partial<Prefs>) {
  state = { ...state, ...p }
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* 隐私模式下忽略 */ }
  apply()
  subs.forEach(f => f())
}
export const getPrefs = () => state
export const usePrefs = () => useSyncExternalStore(cb => { subs.add(cb); return () => subs.delete(cb) }, () => state)

export const reduceMotionOn = (p: Prefs = state) => p.reduceMotion === 'on' || (p.reduceMotion === 'system' && !!mq?.matches)

function apply() { document.documentElement.dataset.reduceMotion = String(reduceMotionOn()) }
apply()

/** 设备能力：无 WebGL 时静态降级；低性能设备降低像素比与粒子 */
export const device = (() => {
  let webgl = false
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    webgl = !!gl
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch { /* noop */ }
  const cores = navigator.hardwareConcurrency || 4
  const mem = (navigator as any).deviceMemory || 8
  const coarse = matchMedia('(pointer: coarse)').matches
  const lowPower = cores <= 4 || mem <= 4 || coarse
  return { webgl, lowPower, coarse }
})()

export function effectiveQuality(p: Prefs = state): 'high' | 'low' | 'off' {
  if (!device.webgl || p.quality === 'off') return 'off'
  if (p.quality === 'auto') return device.lowPower ? 'off' : 'low'
  return p.quality
}
