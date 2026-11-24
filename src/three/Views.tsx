import { lazy, Suspense } from 'react'
import { effectiveQuality, usePrefs } from '../lib/prefs'
import { StaticIcon } from '../ui/StaticIcon'
import type { IRef } from './interaction'
import type { ModelKey } from './models'

export interface ModelViewProps { kind: ModelKey; ix?: IRef; className?: string; z?: number; shadow?: boolean; fit?: boolean }
export interface CrystalViewProps { state?: string; className?: string }

const Model = lazy(() => import('./Stage').then(m => ({ default: m.ModelView })))
const Crystal = lazy(() => import('./Stage').then(m => ({ default: m.CrystalView })))

export function ModelView(props: ModelViewProps) {
  const quality = effectiveQuality(usePrefs())
  const preview = <div className={props.className}><StaticIcon kind={props.kind} /></div>
  if (quality === 'off') return preview
  return <Suspense fallback={preview}><Model {...props} /></Suspense>
}

export function CrystalView(props: CrystalViewProps) {
  const quality = effectiveQuality(usePrefs())
  const preview = <div className={props.className}><StaticIcon kind="summary" /></div>
  if (quality === 'off') return preview
  return <Suspense fallback={preview}><Crystal {...props} /></Suspense>
}
