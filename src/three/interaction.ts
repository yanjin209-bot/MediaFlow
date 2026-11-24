import type { MutableRefObject } from 'react'

/** DOM 与 3D 共享的交互状态（每张卡片一个） */
export interface Interact { hover: boolean; x: number; y: number; press: number; state?: string }
export const newInteract = (): Interact => ({ hover: false, x: 0, y: 0, press: 0 })
export type IRef = MutableRefObject<Interact>
