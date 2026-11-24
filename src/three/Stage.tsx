// 全站共享一个 WebGL 上下文：各处的 <ModelView> 通过 drei View 剪裁渲染，离屏视图自动跳过
import { Component, Suspense, useMemo, useRef, type ReactNode } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { View, Sparkles, AdaptiveDpr } from '@react-three/drei'
import * as THREE from 'three'
import { Cam, Rig, Studio, BlobShadow, Candy, Star } from './kit'
import { MODELS, CrystalCore } from './models'
import { usePrefs, effectiveQuality, reduceMotionOn, getPrefs } from '../lib/prefs'
import type { ModelViewProps, CrystalViewProps } from './Views'

/** 3D 出错时静默降级，不影响页面功能 */
class Safe extends Component<{ children: ReactNode }, { err: boolean }> {
  state = { err: false }
  static getDerivedStateFromError() { return { err: true } }
  componentDidCatch(e: unknown) { console.warn('[3D] 视图已降级：', e) }
  render() { return this.state.err ? null : this.props.children }
}

export function GLStage() {
  const prefs = usePrefs()
  const q = effectiveQuality(prefs)
  if (q === 'off') return null
  return (
    <Canvas
      className="gl-layer"
      style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 1 }}
      dpr={q === 'high' ? [1, 2] : 1}
      gl={{ antialias: q === 'high', alpha: true, powerPreference: q === 'high' ? 'high-performance' : 'low-power' }}
      eventSource={document.getElementById('root')!}
      onCreated={({ gl }) => { gl.toneMapping = THREE.NeutralToneMapping; gl.toneMappingExposure = 1.0 }}
    >
      <View.Port />
      <AdaptiveDpr pixelated={false} />
    </Canvas>
  )
}

/**
 * 自适应镜头：按视图宽高比计算距离，保证模型（含底座、悬停放大、抬升与指针倾斜）完整入镜。
 * 底座前沿离镜头更近（约 +1.4），透视下会比高度本身更靠下，所以底部要按前沿深度计算。
 * minZ 为调用方期望的最小距离。
 */
function FitCam({ minZ = 6, fov = 32, y = -0.12 }: { minZ?: number; fov?: number; y?: number }) {
  const size = useThree(s => s.size)
  const t = Math.tan(THREE.MathUtils.degToRad(fov / 2))
  const aspect = size.width / Math.max(1, size.height)
  const front = 1.4, bottom = -1.5, top = 1.45, halfW = 1.75
  const z = Math.max(
    minZ,
    front + (y - bottom) / t,        // 底座前沿不出下边
    (top - y) / t,                   // 顶部星光、拍板不出上边
    0.6 + halfW / (t * aspect),      // 左右（窄视图时；最宽处是光环与底座中部）
  )
  return <Cam z={z} fov={fov} y={y} />
}

/** 单个功能模型视图；无 WebGL / 关闭 3D 时显示静态预览 */
export function ModelView({ kind, ix, className = '', z = 6.2, shadow = true, fit = true }: ModelViewProps) {
  const M = MODELS[kind]
  return (
    <View className={className}>
      <Safe>
        <Suspense fallback={null}>
          {fit ? <FitCam minZ={z} /> : <Cam z={z} />}
          <Studio />
          <Rig ix={ix}>
            <M ix={ix} />
          </Rig>
          {shadow && <BlobShadow y={-1.25} size={3} />}
        </Suspense>
      </Safe>
    </View>
  )
}

/** 任务状态晶体（总结页使用） */
export function CrystalView({ state, className = '' }: CrystalViewProps) {
  const prefs = usePrefs()
  return (
    <View className={className}>
      <Safe>
        <Cam z={5} />
        <Studio />
        <Rig float={0.6}><CrystalCore state={state} size={1.05} /></Rig>
        <Sparkles count={effectiveQuality(prefs) === 'high' ? 30 : 12} scale={[3, 3, 2]} size={2.5} speed={0.4} color="#E9D5FF" />
        <BlobShadow y={-1.35} size={2.6} opacity={0.3} />
      </Safe>
    </View>
  )
}

// ---------- Hero：参考插画上方叠加可交互的 3D 星光、玻璃气泡与花瓣 ----------
const pointer = { x: 0, y: 0 }
if (typeof window !== 'undefined') {
  window.addEventListener('pointermove', e => { pointer.x = (e.clientX / innerWidth) * 2 - 1; pointer.y = (e.clientY / innerHeight) * 2 - 1 }, { passive: true })
}

function Drift({ children, seed, amp = 0.15, speed = 0.6, depth = 1 }: { children: ReactNode; seed: number; amp?: number; speed?: number; depth?: number }) {
  const g = useRef<THREE.Group>(null!)
  const base = useRef<THREE.Vector3 | null>(null)
  useFrame(st => {
    if (!base.current) base.current = g.current.position.clone()
    const rm = reduceMotionOn(getPrefs())
    const t = rm ? 0 : st.clock.elapsedTime * speed + seed
    g.current.position.set(
      base.current.x + Math.sin(t) * amp + (rm ? 0 : pointer.x * 0.25 * depth),
      base.current.y + Math.cos(t * 1.3) * amp - (rm ? 0 : pointer.y * 0.18 * depth),
      base.current.z,
    )
    g.current.rotation.z = rm ? 0 : Math.sin(t * 0.7) * 0.2
  })
  return <group ref={g}>{children}</group>
}

function PetalMesh({ seed }: { seed: number }) {
  const m = useRef<THREE.Mesh>(null!)
  const geo = useMemo(() => {
    const s = new THREE.Shape(); s.moveTo(0, -0.1); s.quadraticCurveTo(0.1, 0, 0, 0.12); s.quadraticCurveTo(-0.1, 0, 0, -0.1)
    return new THREE.ShapeGeometry(s, 8)
  }, [])
  useFrame(st => {
    if (reduceMotionOn(getPrefs())) return
    const t = st.clock.elapsedTime * 0.25 + seed * 7.3
    const k = t % 1
    m.current.position.set(Math.sin(seed * 9 + t * 3) * 3.2 + (seed - 0.5) * 2, 3 - ((t + seed) % 1) * 6.5, Math.cos(seed * 5) * 0.8)
    m.current.rotation.set(t * 3 + seed, t * 2, t * 4)
    void k
  })
  return <mesh ref={m} geometry={geo}><meshStandardMaterial color="#FFC6E6" emissive="#FF9FD6" emissiveIntensity={0.35} side={THREE.DoubleSide} transparent opacity={0.9} /></mesh>
}

export function HeroView({ className = '' }: { className?: string }) {
  const prefs = usePrefs()
  const q = effectiveQuality(prefs)
  if (q === 'off') return null
  const petals = q === 'high' ? 14 : 6
  return (
    <View className={className}>
      <Safe>
        <Suspense fallback={null}>
          <Cam z={8} fov={35} />
          <Studio warm />
          <Drift seed={0} depth={1.2}><Star position={[-2.6, 2.1, 0.5]} r={0.22} color="#B9F0FF" /></Drift>
          <Drift seed={1.7} depth={0.8}><Star position={[-0.4, 2.6, 0]} r={0.14} color="#FFD1EE" phase={1} /></Drift>
          <Drift seed={3.1} depth={1.4}><Star position={[2.4, 1.6, 0.6]} r={0.18} color="#B9F0FF" phase={2} /></Drift>
          <Drift seed={4.2} depth={0.6}><Star position={[-3.1, -0.6, 0.3]} r={0.12} color="#FFD1EE" phase={0.4} /></Drift>
          <Drift seed={2.4} amp={0.2} depth={1.6}>
            <mesh position={[2.9, -0.4, 0.5]}><sphereGeometry args={[0.2, 32, 32]} /><Candy color="#C9B8FF" glow={0.4} transmission={0.5} /></mesh>
          </Drift>
          <Drift seed={5.3} amp={0.18} depth={1}>
            <mesh position={[-1.6, 0.9, 0.2]}><sphereGeometry args={[0.12, 24, 24]} /><Candy color="#FFC2E5" glow={0.5} /></mesh>
          </Drift>
          {Array.from({ length: petals }).map((_, i) => <PetalMesh key={i} seed={i / petals} />)}
          <Sparkles count={q === 'high' ? 50 : 18} scale={[8, 6, 3]} size={3.2} speed={0.35} color="#FFFFFF" opacity={0.9} />
        </Suspense>
      </Safe>
    </View>
  )
}
