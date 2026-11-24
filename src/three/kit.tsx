// 3D 基础：材质规范、光照、交互状态、贴图工具
import { useMemo, useRef, type ReactNode } from 'react'
import { useFrame } from '@react-three/fiber'
import { Environment, Lightformer, PerspectiveCamera } from '@react-three/drei'
import * as THREE from 'three'
import { getPrefs, reduceMotionOn, effectiveQuality } from '../lib/prefs'

import type { IRef } from './interaction'

export const PALETTE = {
  dream: '#A78BFA', glacier: '#93C5FD', sakura: '#F9A8D4', pearl: '#FAFAFF', ink: '#242138',
  lilac: '#C9B8FF', mint: '#A7F3D0', butter: '#FDE7B0', deep: '#6D5BD0',
}

const hq = () => effectiveQuality() === 'high'

/** 细腻陶瓷 */
export function Ceramic({ color = PALETTE.pearl, rough = 0.36 }: { color?: string; rough?: number }) {
  return <meshPhysicalMaterial color={color} roughness={rough} metalness={0} clearcoat={1} clearcoatRoughness={0.18} sheen={0.6} sheenRoughness={0.6} sheenColor="#ffffff" />
}
/** 珍珠金属：低金属度 + 虹彩 */
export function Pearl({ color = '#F4EEFF' }: { color?: string }) {
  return <meshPhysicalMaterial color={color} roughness={0.24} metalness={0.45} clearcoat={1} clearcoatRoughness={0.1} iridescence={1} iridescenceIOR={1.35} iridescenceThicknessRange={[180, 520]} />
}
/** 磨砂玻璃：高画质用真实透射，低画质用半透明近似 */
export function Frost({ color = '#E9E3FF', opacity = 0.55 }: { color?: string; opacity?: number }) {
  return hq()
    ? <meshPhysicalMaterial color={color} roughness={0.3} transmission={0.85} thickness={0.8} ior={1.35} clearcoat={1} clearcoatRoughness={0.25} attenuationColor={color} attenuationDistance={0.9} iridescence={0.4} />
    : <meshPhysicalMaterial color={color} roughness={0.3} transparent opacity={opacity} clearcoat={1} depthWrite={false} />
}
/** 半透明晶体 */
export function Crystal({ color = '#C4B5FD', glow = 0.25 }: { color?: string; glow?: number }) {
  return hq()
    ? <meshPhysicalMaterial color={color} roughness={0.04} transmission={1} thickness={1.4} ior={1.55} iridescence={1} iridescenceIOR={1.6} iridescenceThicknessRange={[100, 800]} clearcoat={1} emissive={color} emissiveIntensity={glow} attenuationColor="#B69DFF" attenuationDistance={1.1} />
    : <meshPhysicalMaterial color={color} roughness={0.12} metalness={0.1} transparent opacity={0.85} iridescence={1} iridescenceThicknessRange={[100, 800]} clearcoat={1} emissive={color} emissiveIntensity={glow + 0.15} />
}
/** 柔和发光 */
export function Glow({ color = PALETTE.sakura, intensity = 1.6 }: { color?: string; intensity?: number }) {
  return <meshStandardMaterial color={color} emissive={color} emissiveIntensity={intensity} toneMapped={false} />
}

/** 柔光棚：程序化灯箱生成环境反射，无需外部 HDR */
export function Studio({ warm = false }: { warm?: boolean }) {
  return (
    <>
      <ambientLight intensity={0.28} color="#EDE6FF" />
      <directionalLight position={[3, 5, 4]} intensity={1.6} color="#FFFFFF" />
      <directionalLight position={[-4, 2, -2]} intensity={0.6} color={PALETTE.glacier} />
      <pointLight position={[-2, -1.5, 3]} intensity={6} distance={8} color={PALETTE.sakura} />
      <Environment resolution={64} frames={1}>
        <Lightformer form="rect" intensity={1.5} position={[0, 4, 2]} scale={[6, 2, 1]} rotation-x={Math.PI / 2} color="#ffffff" />
        <Lightformer form="ring" intensity={1.6} position={[-4, 1, 1]} scale={2.5} color={PALETTE.glacier} />
        <Lightformer form="ring" intensity={1.6} position={[4, 0, 1]} scale={2.5} color={warm ? '#FFD6E8' : PALETTE.sakura} />
        <Lightformer form="rect" intensity={1} position={[0, -3, 3]} scale={[8, 1, 1]} color={PALETTE.dream} />
        <mesh scale={30}><sphereGeometry /><meshBasicMaterial color="#8F7FD6" side={THREE.BackSide} /></mesh>
      </Environment>
    </>
  )
}

/** 柔和地面投影（径向渐变贴图，代价远低于实时阴影） */
let shadowTex: THREE.Texture | null = null
export function BlobShadow({ y = -1.05, size = 2.4, opacity = 0.35 }: { y?: number; size?: number; opacity?: number }) {
  if (!shadowTex) {
    const c = document.createElement('canvas'); c.width = c.height = 128
    const g = c.getContext('2d')!
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64)
    grd.addColorStop(0, 'rgba(76,52,170,0.55)'); grd.addColorStop(0.5, 'rgba(76,52,170,0.18)'); grd.addColorStop(1, 'rgba(76,52,170,0)')
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128)
    shadowTex = new THREE.CanvasTexture(c)
  }
  return (
    <mesh rotation-x={-Math.PI / 2} position-y={y} renderOrder={-1}>
      <planeGeometry args={[size, size * 0.6]} />
      <meshBasicMaterial map={shadowTex} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  )
}

/** 文字贴图（避免额外字体请求） */
export function useLabel(text: string, opts: { fg?: string; bg?: string; w?: number; h?: number; font?: string; radius?: number } = {}) {
  return useMemo(() => {
    const { fg = '#fff', bg = 'transparent', w = 256, h = 128, font = '700 72px Sora, "Microsoft YaHei", sans-serif', radius = 28 } = opts
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const g = c.getContext('2d')!
    if (bg !== 'transparent') { g.fillStyle = bg; g.beginPath(); g.roundRect(0, 0, w, h, radius); g.fill() }
    g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText(text, w / 2, h / 2 + 4)
    const t = new THREE.CanvasTexture(c); t.anisotropy = 4; t.colorSpace = THREE.SRGBColorSpace
    return t
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, opts.fg, opts.bg])
}

const damp = THREE.MathUtils.damp

/**
 * 交互支架：低幅度待机漂浮 + 指针 5~10° 响应 + 悬停放大抬升 + 按压回弹
 */
export function Rig({ ix, children, tilt = 0.14, lift = 0.12, scale = 1, float = 1, baseRot = [0, 0, 0] }: {
  ix?: IRef; children: ReactNode; tilt?: number; lift?: number; scale?: number; float?: number; baseRot?: [number, number, number]
}) {
  const g = useRef<THREE.Group>(null!)
  const seed = useMemo(() => Math.random() * 10, [])
  const vel = useRef(0)
  const sc = useRef(scale)
  useFrame((st, dt) => {
    const d = Math.min(dt, 1 / 20)
    const reduce = reduceMotionOn(getPrefs())
    const i = ix?.current
    const hover = !!i?.hover
    const t = st.clock.elapsedTime + seed
    const amp = reduce ? 0 : float
    g.current.position.y = damp(g.current.position.y, (hover ? lift : 0) + Math.sin(t * 0.9) * 0.05 * amp, 6, d)
    g.current.rotation.x = damp(g.current.rotation.x, baseRot[0] + (i ? -i.y * tilt : 0) + Math.sin(t * 0.6) * 0.03 * amp, 5, d)
    g.current.rotation.y = damp(g.current.rotation.y, baseRot[1] + (i ? i.x * tilt * 1.4 : 0) + Math.sin(t * 0.4) * 0.06 * amp, 5, d)
    g.current.rotation.z = baseRot[2]
    // 弹簧缩放：悬停 1.06，按压 0.96
    const target = scale * (hover ? 1.06 : 1) * (i?.press ? 0.95 : 1)
    const k = 170, c = 14
    vel.current += (k * (target - sc.current) - c * vel.current) * d
    sc.current += vel.current * d
    g.current.scale.setScalar(reduce ? target : sc.current)
  })
  return <group ref={g}>{children}</group>
}

export function Cam({ z = 6, fov = 32, y = 0.15 }: { z?: number; fov?: number; y?: number }) {
  return <PerspectiveCamera makeDefault position={[0, y, z]} fov={fov} />
}

// ---------- 参考图风格：糖果玻璃 + 发光底座 ----------

/** 糖果玻璃：高光清漆 + 轻微自发光，高画质下带少量透射 */
export function Candy({ color, glow = 0.18, vertexColors = false, transmission }: { color: string; glow?: number; vertexColors?: boolean; transmission?: number }) {
  const t = hq() ? Math.min(0.12, transmission ?? 0) : 0
  return (
    <meshPhysicalMaterial color={color} vertexColors={vertexColors} roughness={0.16} metalness={0.05} clearcoat={1} clearcoatRoughness={0.06}
      sheen={0.4} sheenColor="#ffffff" emissive={vertexColors ? '#000000' : color} emissiveIntensity={vertexColors ? 0 : glow}
      transmission={t} thickness={t ? 0.8 : 0} ior={1.4} iridescence={0.35} iridescenceIOR={1.3} />
  )
}
/** 银色珍珠金属（耳机、麦克风） */
export function Silver({ color = '#D9D4F5' }: { color?: string }) {
  return <meshPhysicalMaterial color={color} metalness={0.85} roughness={0.22} clearcoat={1} clearcoatRoughness={0.1} iridescence={0.5} iridescenceIOR={1.4} />
}

/** 按函数给几何体顶点着色，用于渐变箭头、渐变光环 */
export function gradientize(geo: THREE.BufferGeometry, stops: string[], t: (x: number, y: number, z: number) => number) {
  const pos = geo.attributes.position
  const cols = stops.map(c => new THREE.Color(c))
  const arr = new Float32Array(pos.count * 3)
  const c = new THREE.Color()
  for (let i = 0; i < pos.count; i++) {
    const k = THREE.MathUtils.clamp(t(pos.getX(i), pos.getY(i), pos.getZ(i)), 0, 1) * (cols.length - 1)
    const a = Math.floor(Math.min(k, cols.length - 1.0001))
    c.copy(cols[a]).lerp(cols[a + 1], k - a)
    arr.set([c.r, c.g, c.b], i * 3)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3))
  return geo
}

let glowTex: THREE.Texture | null = null
function glowTexture() {
  if (glowTex) return glowTex
  const c = document.createElement('canvas'); c.width = c.height = 128
  const g = c.getContext('2d')!
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.35, 'rgba(255,255,255,.45)'); grd.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128)
  glowTex = new THREE.CanvasTexture(c)
  return glowTex
}
/** 柔光晕（加色混合的平面） */
export function Halo({ color = '#FF8BE0', size = 2, opacity = 0.7, ...rest }: { color?: string; size?: number; opacity?: number } & JSX_Group) {
  return (
    <mesh {...rest}>
      <planeGeometry args={[size, size]} />
      <meshBasicMaterial map={glowTexture()} color={color} transparent opacity={opacity} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </mesh>
  )
}
type JSX_Group = { position?: [number, number, number]; rotation?: [number, number, number]; scale?: number | [number, number, number] }

/** 发光玻璃底座：参考图中所有功能图标共用 */
export function Pedestal({ ix, y = -1.05, radius = 1.3 }: { ix?: IRef; y?: number; radius?: number }) {
  const ring = useRef<THREE.Mesh>(null!)
  const halo = useRef<THREE.Mesh>(null!)
  const h = useHoverAmount(ix, 4)
  useFrame(st => {
    const pulse = reduceMotionOn(getPrefs()) ? 0 : Math.sin(st.clock.elapsedTime * 2.2) * 0.08
    ;(ring.current.material as THREE.MeshStandardMaterial).emissiveIntensity = 2 + h.current * 1.6 + pulse * 4
    ;(halo.current.material as THREE.MeshBasicMaterial).opacity = 0.45 + h.current * 0.35 + pulse
  })
  const R = radius
  return (
    <group position-y={y}>
      <mesh position-y={-0.07}><cylinderGeometry args={[R, R * 1.02, 0.18, 96]} /><Candy color="#9C8BFF" glow={0.22} transmission={0.25} /></mesh>
      <mesh position-y={0.025}><cylinderGeometry args={[R * 0.88, R * 0.9, 0.03, 96]} /><Candy color="#C9BEFF" glow={0.25} /></mesh>
      <mesh position-y={-0.16} rotation-x={Math.PI / 2}><torusGeometry args={[R * 1.01, 0.018, 8, 96]} /><Glow color={PALETTE.glacier} intensity={1.6} /></mesh>
      <mesh ref={ring} position-y={0.05} rotation-x={Math.PI / 2}><torusGeometry args={[R * 0.55, 0.028, 10, 96]} /><Glow color="#FF7FD8" intensity={2} /></mesh>
      <mesh ref={halo} rotation-x={-Math.PI / 2} position-y={0.06}>
        <planeGeometry args={[R * 1.9, R * 1.9]} />
        <meshBasicMaterial map={glowTexture()} color="#FF8BE0" transparent opacity={0.5} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
    </group>
  )
}

/** 四角星（参考图中的星光点缀） */
export function starGeometry(r = 0.2, depth = 0.05) {
  const s = new THREE.Shape()
  const k = 0.22
  s.moveTo(0, r)
  s.quadraticCurveTo(r * k, r * k, r, 0)
  s.quadraticCurveTo(r * k, -r * k, 0, -r)
  s.quadraticCurveTo(-r * k, -r * k, -r, 0)
  s.quadraticCurveTo(-r * k, r * k, 0, r)
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: depth * 0.6, bevelSize: r * 0.08, bevelSegments: 3, curveSegments: 10 })
  g.center()
  return g
}
export function Star({ color = '#9BE7FF', r = 0.18, phase = 0, ...rest }: { color?: string; r?: number; phase?: number } & JSX_Group) {
  const m = useRef<THREE.Mesh>(null!)
  const geo = useMemo(() => starGeometry(r), [r])
  useFrame(st => {
    if (reduceMotionOn(getPrefs())) return
    const t = st.clock.elapsedTime + phase
    m.current.scale.setScalar(0.85 + Math.sin(t * 2.4) * 0.15)
    m.current.rotation.y = Math.sin(t * 0.8) * 0.5
  })
  return <mesh ref={m} geometry={geo} {...rest}><Candy color={color} glow={0.55} /></mesh>
}

/** 帮助模型在悬停时做插值动画：返回 0~1 的平滑值 */
export function useHoverAmount(ix?: IRef, speed = 5) {
  const v = useRef(0)
  useFrame((_, dt) => {
    const target = ix?.current.hover ? 1 : 0
    v.current = reduceMotionOn(getPrefs()) ? target : damp(v.current, target, speed, Math.min(dt, 0.05))
  })
  return v
}
