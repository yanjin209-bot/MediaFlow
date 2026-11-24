import { createContext, useContext, type RefObject } from 'react'
import type { MaterialDetail, Task, TaskType } from '../../../shared/types'
import type { FileWithState } from '../../lib/api'

export interface MatCtx {
  d: MaterialDetail & { files: FileWithState[] }
  refresh: () => Promise<void>
  mediaRef: RefObject<HTMLMediaElement | null>
  seek: (sec: number) => void
  run: (type: TaskType, params: Record<string, unknown>) => Promise<Task | null>
}
export const Ctx = createContext<MatCtx>(null!)
export const useMat = () => useContext(Ctx)

export const latestTask = (tasks: Task[], type: TaskType, pred: (t: Task) => boolean = () => true) =>
  tasks.filter(t => t.type === type && pred(t)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
