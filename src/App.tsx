import { lazy, Suspense, useEffect } from 'react'
import { Routes, Route, matchPath, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { TopBar, Sidebar } from './ui/Nav'
import { ToastHost } from './ui/bits'
import { usePrefs, effectiveQuality } from './lib/prefs'

const Home = lazy(() => import('./pages/Home'))

const GLStage = lazy(() => import('./three/Stage').then(m => ({ default: m.GLStage })))
const Backdrop = lazy(() => import('./three/Backdrop').then(m => ({ default: m.Backdrop })))
const ToolsIndex = lazy(() => import('./pages/Tools').then(m => ({ default: m.ToolsIndex })))
const ToolEntry = lazy(() => import('./pages/Tools').then(m => ({ default: m.ToolEntry })))
const Workspace = lazy(() => import('./pages/Workspace'))
const MaterialPage = lazy(() => import('./pages/material/MaterialPage'))
const Tasks = lazy(() => import('./pages/Tasks'))
const Settings = lazy(() => import('./pages/Settings'))
const Guide = lazy(() => import('./pages/Guide'))

function Page({ children }: { children: React.ReactNode }) {
  return (
    <motion.main initial={{ opacity: 0, y: 12, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -6, filter: 'blur(4px)' }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }} className="relative">
      {children}
    </motion.main>
  )
}

export default function App() {
  const loc = useLocation()
  const quality = effectiveQuality(usePrefs())
  const showModels = quality !== 'off' && ['/', '/tools/:tool?', '/m/:id/:tool?'].some(pattern => matchPath(pattern, loc.pathname))
  // 同一素材内切换工具不重放整页入场动画
  const key = loc.pathname.split('/').slice(0, 3).join('/')
  useEffect(() => { window.scrollTo({ top: 0 }) }, [key])
  return (
    <ToastHost>
      <div className="sky" />
      {quality === 'high' && matchPath('/', loc.pathname) && <Suspense fallback={null}><Backdrop /></Suspense>}
      <TopBar />
      <Sidebar />
      {showModels && <Suspense fallback={null}><GLStage /></Suspense>}
      <div className="lg:pl-[184px]">
        <Suspense fallback={<div className="h-screen" />}>
          <AnimatePresence mode="wait">
            <Routes location={loc} key={key}>
              <Route path="/" element={<Page><Home /></Page>} />
              <Route path="/tools" element={<Page><ToolsIndex /></Page>} />
              <Route path="/tools/:tool" element={<Page><ToolEntry /></Page>} />
              <Route path="/workspace" element={<Page><Workspace /></Page>} />
              <Route path="/m/:id/:tool?" element={<Page><MaterialPage /></Page>} />
              <Route path="/tasks" element={<Page><Tasks /></Page>} />
              <Route path="/settings" element={<Page><Settings /></Page>} />
              <Route path="/guide" element={<Page><Guide /></Page>} />
              <Route path="*" element={<Page><div className="pt-40 text-center text-ink-3">页面不存在</div></Page>} />
            </Routes>
          </AnimatePresence>
        </Suspense>
        <footer className="relative mx-auto flex max-w-[1320px] flex-wrap items-center justify-center gap-4 px-5 pb-8 pt-4 text-xs text-ink-3 md:px-8">
          <span>仅处理你有权下载与编辑的内容 · 素材与结果按访客隔离 · 产物定时清理</span>
        </footer>
      </div>
    </ToastHost>
  )
}
