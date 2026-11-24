import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { MotionConfig } from 'motion/react'
import App from './App'
import './index.css'
import { usePrefs, reduceMotionOn } from './lib/prefs'

function Root() {
  const p = usePrefs()
  return (
    <MotionConfig reducedMotion={reduceMotionOn(p) ? 'always' : 'never'}>
      <BrowserRouter><App /></BrowserRouter>
    </MotionConfig>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
