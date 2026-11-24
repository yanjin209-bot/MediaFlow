// 六个功能的 3D 模型，按参考图建模：糖果玻璃材质 + 发光底座 + 星光点缀
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { RoundedBox } from '@react-three/drei'
import * as THREE from 'three'
import { Candy, Glow, Pedestal, Silver, Star, gradientize, useHoverAmount } from './kit'
import type { IRef } from './interaction'
import { getPrefs, reduceMotionOn, effectiveQuality } from '../lib/prefs'

const lerp = THREE.MathUtils.lerp
const rm = () => reduceMotionOn(getPrefs())
const seg = (n: number) => Math.max(8, Math.round(n * (effectiveQuality() === 'high' ? 1 : 0.6)))

// ---------- 形状工具 ----------
function roundedTriangle(size = 0.5, radius = 0.1) {
  const s = new THREE.Shape()
  const pts = [new THREE.Vector2(-size * 0.42, size * 0.55), new THREE.Vector2(size * 0.6, 0), new THREE.Vector2(-size * 0.42, -size * 0.55)]
  for (let i = 0; i < 3; i++) {
    const p = pts[i], prev = pts[(i + 2) % 3], next = pts[(i + 1) % 3]
    const a = p.clone().add(prev.clone().sub(p).setLength(radius))
    const b = p.clone().add(next.clone().sub(p).setLength(radius))
    if (i === 0) s.moveTo(a.x, a.y); else s.lineTo(a.x, a.y)
    s.quadraticCurveTo(p.x, p.y, b.x, b.y)
  }
  s.closePath()
  return s
}
const extrude = (s: THREE.Shape | THREE.Shape[], depth: number, bevel = 0.04, curve = 12) => {
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: curve })
  g.center()
  return g
}
function roundRect(w: number, h: number, r: number, tail?: { x: number; w: number; d: number; dx?: number }) {
  const s = new THREE.Shape()
  const x = -w / 2, y = -h / 2
  s.moveTo(x + r, y)
  if (tail) { s.lineTo(tail.x, y); s.lineTo(tail.x + (tail.dx ?? 0), y - tail.d); s.lineTo(tail.x + tail.w, y) }
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r)
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r)
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y)
  return s
}
/** 字母 A / I / C 的轮廓（无需外部字体文件） */
function letterA(h = 0.8) {
  const w = h * 0.78, t = h * 0.2
  const s = new THREE.Shape()
  s.moveTo(-w / 2, -h / 2); s.lineTo(-t * 0.55, h / 2); s.lineTo(t * 0.55, h / 2); s.lineTo(w / 2, -h / 2)
  s.lineTo(w / 2 - t, -h / 2); s.lineTo(w / 2 - t * 1.45, -h / 2 + h * 0.2); s.lineTo(-w / 2 + t * 1.45, -h / 2 + h * 0.2); s.lineTo(-w / 2 + t, -h / 2)
  s.closePath()
  const hole = new THREE.Path()
  hole.moveTo(-w * 0.13, -h / 2 + h * 0.36); hole.lineTo(0, h * 0.2); hole.lineTo(w * 0.13, -h / 2 + h * 0.36); hole.closePath()
  s.holes.push(hole)
  return s
}
const letterI = (h = 0.8) => roundRect(h * 0.2, h, h * 0.03)
function letterC(R = 0.36, t = 0.13) {
  const s = new THREE.Shape()
  const a0 = 0.75, a1 = Math.PI * 2 - 0.75
  s.absarc(0, 0, R, a0, a1, false)
  s.absarc(0, 0, R - t, a1, a0, true)
  s.closePath()
  return s
}

/** 椭圆光环（渐变顶点色） */
function OrbitRing({ rx = 1.4, rz = 0.55, tube = 0.03, colors = ['#FF8BD8', '#9C8BFF', '#7FD8FF', '#FF8BD8'], tilt = 0.18, spin = 0.25, ix, children }: { rx?: number; rz?: number; tube?: number; colors?: string[]; tilt?: number; spin?: number; ix?: IRef; children?: React.ReactNode }) {
  const g = useRef<THREE.Group>(null!)
  const h = useHoverAmount(ix)
  const geo = useMemo(() => {
    const curve = new THREE.EllipseCurve(0, 0, rx, rz, 0, Math.PI * 2, false, 0)
    const pts = curve.getPoints(160).map(p => new THREE.Vector3(p.x, 0, p.y))
    const tubeGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 200, tube, 10, true)
    return gradientize(tubeGeo, colors, (x, _y, z) => (Math.atan2(z / rz, x / rx) + Math.PI) / (Math.PI * 2))
  }, [rx, rz, tube])
  useFrame((_, dt) => { if (!rm()) g.current.rotation.y += (spin + h.current * 0.8) * Math.min(dt, 0.05) })
  return (
    <group rotation={[0.38, 0, tilt]}>
      <group ref={g}>
        <mesh geometry={geo}><meshPhysicalMaterial vertexColors roughness={0.15} clearcoat={1} emissive="#ffffff" emissiveIntensity={0.08} transparent opacity={0.92} /></mesh>
        {children}
      </group>
    </group>
  )
}

// ---------- 1. 视频下载：场记板 + 屏幕播放键 + 玻璃云朵下载 ----------
let stripeTex: THREE.Texture | null = null
function stripes() {
  if (stripeTex) return stripeTex
  const c = document.createElement('canvas'); c.width = 512; c.height = 64
  const g = c.getContext('2d')!
  g.fillStyle = '#3B2F72'; g.fillRect(0, 0, 512, 64)
  g.fillStyle = '#FFB792'
  for (let x = -64; x < 576; x += 96) { g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 44, 64); g.lineTo(x + 84, 0); g.lineTo(x + 40, 0); g.closePath(); g.fill() }
  stripeTex = new THREE.CanvasTexture(c); stripeTex.colorSpace = THREE.SRGBColorSpace; stripeTex.anisotropy = 8
  return stripeTex
}
function StripeBar({ w = 1.75 }: { w?: number }) {
  return (
    <group>
      <RoundedBox args={[w, 0.26, 0.24]} radius={0.07} smoothness={4}><meshPhysicalMaterial color="#3B2F72" roughness={0.25} clearcoat={1} /></RoundedBox>
      <mesh position-z={0.121}><planeGeometry args={[w - 0.12, 0.2]} /><meshPhysicalMaterial map={stripes()} roughness={0.25} clearcoat={1} /></mesh>
    </group>
  )
}

export function VideoDownloadModel({ ix }: { ix?: IRef }) {
  const h = useHoverAmount(ix)
  const arm = useRef<THREE.Group>(null!)
  const cloud = useRef<THREE.Group>(null!)
  const arrow = useRef<THREE.Mesh>(null!)
  const tri = useMemo(() => extrude(roundedTriangle(0.5, 0.08), 0.06, 0.03), [])
  const arrowGeo = useMemo(() => {
    const s = new THREE.Shape()
    s.moveTo(-0.06, 0.22); s.lineTo(0.06, 0.22); s.lineTo(0.06, -0.02); s.lineTo(0.16, -0.02); s.lineTo(0, -0.2); s.lineTo(-0.16, -0.02); s.lineTo(-0.06, -0.02); s.closePath()
    return extrude(s, 0.05, 0.03)
  }, [])
  useFrame(st => {
    const t = st.clock.elapsedTime, k = h.current
    // 悬停时拍板开合
    const clap = rm() ? 0 : k * Math.max(0, Math.sin(t * 5)) * 0.25
    arm.current.rotation.z = 0.26 + clap
    cloud.current.position.y = -0.35 + (rm() ? 0 : Math.sin(t * 1.4) * 0.035) + k * 0.05
    arrow.current.position.y = -0.02 - (rm() ? 0 : ((t * 1.2) % 1) * 0.12 * k)
  })
  return (
    <group position={[0, 0.1, 0]}>
      <group position={[-0.12, 0, 0]}>
        {/* 板身与屏幕 */}
        <RoundedBox args={[1.75, 1.05, 0.22]} radius={0.12} smoothness={5} position={[0, -0.22, 0]}><Candy color="#8A6BFF" glow={0.25} /></RoundedBox>
        <RoundedBox args={[1.5, 0.82, 0.06]} radius={0.08} smoothness={4} position={[0, -0.24, 0.1]}><Candy color="#5634F0" glow={0.55} /></RoundedBox>
        <mesh geometry={tri} position={[0.02, -0.24, 0.17]} scale={0.95}><Candy color="#F4F0FF" glow={0.35} /></mesh>
        {/* 下拍条 */}
        <group position={[0, 0.42, 0]}><StripeBar /></group>
        {/* 上拍条：以左端为铰点 */}
        <group ref={arm} position={[-0.86, 0.56, 0]}>
          <group position={[0.875, 0.15, 0]}><StripeBar /></group>
        </group>
        {[0.42, 0.7].map(y => <mesh key={y} position={[-0.72, y, 0.13]} rotation-x={Math.PI / 2}><cylinderGeometry args={[0.06, 0.06, 0.04, 20]} /><Candy color="#FFB792" glow={0.3} /></mesh>)}
      </group>
      {/* 玻璃云朵 + 下载箭头 */}
      <group ref={cloud} position={[0.62, -0.35, 0.32]} scale={0.78}>
        {[[0, 0.08, 0.42], [-0.42, -0.08, 0.32], [0.42, -0.06, 0.34], [0.12, 0.28, 0.3]].map(([x, y, r], i) => (
          <mesh key={i} position={[x, y, 0]}><sphereGeometry args={[r, seg(40), seg(40)]} /><Candy color={i === 1 ? '#C9A8FF' : '#8FD0FF'} glow={0.22} transmission={0.35} /></mesh>
        ))}
        <mesh position={[0, -0.18, 0]} scale={[1.75, 0.55, 0.85]}><sphereGeometry args={[0.42, seg(40), seg(40)]} /><Candy color="#A8C4FF" glow={0.22} transmission={0.35} /></mesh>
        <mesh ref={arrow} geometry={arrowGeo} position={[0, -0.02, 0.44]}><Candy color="#FFFFFF" glow={0.5} /></mesh>
      </group>
      <Pedestal ix={ix} y={-0.98} />
    </group>
  )
}

// ---------- 2. 格式转换：双向渐变循环箭头 + 中心播放键 ----------
function ArrowArc({ a0, a1, colors, R = 0.92, w = 0.24, depth = 0.2 }: { a0: number; a1: number; colors: string[]; R?: number; w?: number; depth?: number }) {
  const geo = useMemo(() => {
    const s = new THREE.Shape()
    const ri = R - w / 2, ro = R + w / 2
    s.absarc(0, 0, ro, a0, a1, true)
    // 箭头：在 a1 端
    const dir = a1 < a0 ? -1 : 1
    const tip = a1 + dir * 0.42
    const p = (r: number, a: number) => new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r)
    const o = p(ro + 0.14, a1), tp = p(R, tip), i = p(ri - 0.14, a1)
    s.lineTo(o.x, o.y); s.lineTo(tp.x, tp.y); s.lineTo(i.x, i.y)
    s.absarc(0, 0, ri, a1, a0, false)
    s.closePath()
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 5, curveSegments: 48 })
    g.translate(0, 0, -depth / 2)
    const span = tip - a0
    return gradientize(g, colors, (x, y) => {
      let a = Math.atan2(y, x)
      // 归一化到 a0 → tip 区间
      while (dir < 0 ? a > a0 : a < a0) a += dir < 0 ? -Math.PI * 2 : Math.PI * 2
      while (dir < 0 ? a < a0 - Math.PI * 2 : a > a0 + Math.PI * 2) a -= dir < 0 ? -Math.PI * 2 : Math.PI * 2
      return (a - a0) / span
    })
  }, [a0, a1, R, w, depth])
  return <mesh geometry={geo}><Candy color="#ffffff" vertexColors transmission={0.15} /></mesh>
}

export function ConvertModel({ ix }: { ix?: IRef }) {
  const h = useHoverAmount(ix, 3.5)
  const ring = useRef<THREE.Group>(null!)
  const play = useRef<THREE.Mesh>(null!)
  const tri = useMemo(() => extrude(roundedTriangle(0.62, 0.1), 0.18, 0.07), [])
  const spin = useRef(0)
  useFrame((st, dt) => {
    spin.current += (rm() ? 0 : 0.12 + h.current * 2.2) * Math.min(dt, 0.05)
    ring.current.rotation.z = -spin.current
    play.current.rotation.y = rm() ? 0 : Math.sin(st.clock.elapsedTime * 1.1) * 0.35
    play.current.scale.setScalar(1 + h.current * 0.12)
  })
  return (
    <group position={[0, 0.12, 0]}>
      <group ref={ring} rotation-y={0.12}>
        <ArrowArc a0={Math.PI * 0.95} a1={Math.PI * 0.18} colors={['#A24BFF', '#6F7BFF', '#38C8FF']} />
        <ArrowArc a0={Math.PI * 1.95} a1={Math.PI * 1.18} colors={['#4F6BFF', '#A24BFF', '#FF4FB8']} />
      </group>
      <mesh ref={play} geometry={tri} position={[0.04, 0, 0.05]}><Candy color="#C7B3FF" glow={0.35} transmission={0.4} /></mesh>
      <Pedestal ix={ix} y={-1.1} />
    </group>
  )
}

// ---------- 3. 音乐下载：耳机 + 连音符 + 均衡条 ----------
function BeamedNotes() {
  const geo = useMemo(() => {
    const s = new THREE.Shape()
    // 两根符干 + 斜符杠
    s.moveTo(-0.3, -0.25); s.lineTo(-0.3, 0.42); s.lineTo(0.34, 0.55); s.lineTo(0.34, -0.12); s.lineTo(0.24, -0.12); s.lineTo(0.24, 0.34)
    s.lineTo(-0.2, 0.25); s.lineTo(-0.2, -0.25); s.closePath()
    return extrude(s, 0.08, 0.04)
  }, [])
  return (
    <group>
      <mesh geometry={geo} position={[0, 0.17, 0]}><Candy color="#B46BFF" glow={0.35} /></mesh>
      <mesh position={[-0.36, -0.3, 0.02]} scale={[1.25, 0.95, 0.9]} rotation-z={0.4}><sphereGeometry args={[0.14, seg(32), seg(32)]} /><Candy color="#C77DFF" glow={0.35} /></mesh>
      <mesh position={[0.28, -0.17, 0.02]} scale={[1.25, 0.95, 0.9]} rotation-z={0.4}><sphereGeometry args={[0.14, seg(32), seg(32)]} /><Candy color="#C77DFF" glow={0.35} /></mesh>
    </group>
  )
}
function EqBars({ n = 4, spread = 0.13, ix, color = '#8FD8FF', base = 0.3, phase = 0 }: { n?: number; spread?: number; ix?: IRef; color?: string; base?: number; phase?: number }) {
  const g = useRef<THREE.Group>(null!)
  const h = useHoverAmount(ix)
  useFrame(st => {
    const t = st.clock.elapsedTime
    g.current.children.forEach((b, i) => {
      const shape = [0.6, 1, 0.75, 0.9, 0.5, 0.8][i % 6]
      const wave = rm() ? 0 : Math.sin(t * (2.2 + h.current * 3) + i * 0.9 + phase) * (0.12 + h.current * 0.25)
      b.scale.y = shape + wave
    })
  })
  return (
    <group ref={g}>
      {Array.from({ length: n }).map((_, i) => (
        <mesh key={i} position={[(i - (n - 1) / 2) * spread, 0, 0]}><capsuleGeometry args={[0.04, base, 6, 12]} /><Candy color={color} glow={0.5} transmission={0.3} /></mesh>
      ))}
    </group>
  )
}

export function MusicModel({ ix }: { ix?: IRef }) {
  const h = useHoverAmount(ix)
  const notes = useRef<THREE.Group>(null!)
  const band = useMemo(() => new THREE.TorusGeometry(0.98, 0.1, seg(20), seg(72), Math.PI), [])
  const pad = useMemo(() => new THREE.TorusGeometry(0.98, 0.065, seg(16), seg(48), Math.PI * 0.5), [])
  const wave = useMemo(() => {
    const shapes = [0.1, 0.2, 0.28, 0.16, 0.08].map((hh, i) => { const s = roundRect(0.05, hh, 0.025); s.getPoints(); return { s, x: (i - 2) * 0.08 } })
    return shapes
  }, [])
  useFrame(st => {
    const t = st.clock.elapsedTime
    notes.current.position.y = -0.18 + (rm() ? 0 : Math.sin(t * 1.6) * 0.04) + h.current * 0.08
    notes.current.rotation.z = rm() ? 0 : Math.sin(t * 1.2) * 0.08
  })
  return (
    <group position={[0, 0.05, 0]}>
      {/* 头梁 */}
      <group position={[0, -0.05, 0]} scale={[1, 1, 1.3]}>
        <mesh geometry={band}><Silver color="#E6E1FF" /></mesh>
        <mesh geometry={pad} rotation-z={Math.PI * 0.25} position-z={0.02} scale={1.01}><Candy color="#A970FF" glow={0.3} /></mesh>
      </group>
      {[-1, 1].map(s => (
        <group key={s} position={[s * 0.98, -0.42, 0]} rotation-y={s * -0.55}>
          {/* 连接臂 */}
          <mesh position={[0, 0.3, 0]}><boxGeometry args={[0.1, 0.22, 0.14]} /><Silver /></mesh>
          {/* 耳罩外壳 */}
          <mesh rotation-z={Math.PI / 2}><cylinderGeometry args={[0.4, 0.42, 0.3, seg(48)]} /><Silver color="#D8D0FF" /></mesh>
          <mesh rotation-y={Math.PI / 2} position-x={-s * 0.17}><torusGeometry args={[0.32, 0.1, seg(16), seg(40)]} /><Candy color="#5B3FC4" glow={0.15} /></mesh>
          {/* 外侧发光面板 */}
          <group position-x={s * 0.16} rotation-y={s * Math.PI / 2}>
            <mesh><circleGeometry args={[0.3, seg(40)]} /><Candy color="#8E6BFF" glow={0.45} /></mesh>
            <mesh position-z={0.005}><torusGeometry args={[0.31, 0.018, 8, seg(48)]} /><Glow color="#8FE3FF" intensity={1.8} /></mesh>
            {wave.map((w, i) => <mesh key={i} position={[w.x, 0, 0.012]}><shapeGeometry args={[w.s]} /><meshBasicMaterial color="#FFFFFF" toneMapped={false} /></mesh>)}
          </group>
        </group>
      ))}
      <group ref={notes} position={[0, -0.18, 0.15]} scale={0.95}><BeamedNotes /></group>
      <group position={[-0.45, -0.4, 0.05]}><EqBars n={3} ix={ix} /></group>
      <group position={[0.45, -0.4, 0.05]}><EqBars n={3} ix={ix} phase={1.5} /></group>
      <group position={[0, -0.6, 0]}><OrbitRing rx={1.45} rz={0.5} tube={0.018} tilt={-0.1} ix={ix} spin={0.15}><Star position={[1.45, 0, 0]} r={0.11} color="#9BE7FF" /></OrbitRing></group>
      <Star position={[1.1, 0.2, 0.2]} r={0.12} color="#9BE7FF" phase={1} />
      <Pedestal ix={ix} y={-1.12} radius={1.15} />
    </group>
  )
}

// ---------- 4. AI 视频总结：AI 糖果方块 + 渐变光环 + 星光 ----------
export function SummaryModel({ ix }: { ix?: IRef }) {
  const h = useHoverAmount(ix)
  const tile = useRef<THREE.Group>(null!)
  const a = useMemo(() => extrude(letterA(0.7), 0.08, 0.035), [])
  const i = useMemo(() => extrude(letterI(0.7), 0.08, 0.035), [])
  useFrame(st => {
    const t = st.clock.elapsedTime
    tile.current.rotation.y = -0.22 + (rm() ? 0 : Math.sin(t * 0.7) * 0.08) + h.current * 0.3
    tile.current.position.y = 0.1 + (rm() ? 0 : Math.sin(t * 1.2) * 0.04) + h.current * 0.08
  })
  return (
    <group position={[0, 0.05, 0]}>
      <group position={[0, -0.32, 0]}><OrbitRing rx={1.55} rz={0.62} tube={0.04} tilt={0.16} ix={ix} spin={0.2} /></group>
      <group ref={tile} rotation-z={-0.1}>
        <RoundedBox args={[1.45, 1.1, 0.34]} radius={0.22} smoothness={6}><Candy color="#5A3FFF" glow={0.45} /></RoundedBox>
        <RoundedBox args={[1.28, 0.94, 0.08]} radius={0.16} smoothness={4} position-z={0.14}><Candy color="#7050FF" glow={0.4} /></RoundedBox>
        <mesh geometry={a} position={[-0.17, 0, 0.22]}><Candy color="#F6F2FF" glow={0.6} /></mesh>
        <mesh geometry={i} position={[0.27, 0, 0.22]}><Candy color="#F6F2FF" glow={0.6} /></mesh>
      </group>
      <Star position={[1.0, 0.85, 0]} r={0.2} color="#9BE7FF" />
      <Star position={[-0.95, 0.4, 0.1]} r={0.1} color="#9BE7FF" phase={1.3} />
      <Star position={[0.78, 0.48, 0.15]} r={0.07} color="#FFB3E6" phase={2.1} />
      <Pedestal ix={ix} y={-1.05} radius={1.2} />
    </group>
  )
}

/** AI 晶体核心：总结页根据任务阶段变色变速 */
export function CrystalCore({ ix, state, size = 1 }: { ix?: IRef; state?: string; size?: number }) {
  const g = useRef<THREE.Group>(null!)
  const inner = useRef<THREE.Mesh>(null!)
  const mat = useRef<THREE.MeshStandardMaterial>(null!)
  const h = useHoverAmount(ix)
  const spin = useRef(0)
  useFrame((st, dt) => {
    const s = state || ix?.current.state
    const busy = s === 'parsing' || s === 'transcribing' || s === 'summarizing' || s === 'fetching' || s === 'queued'
    spin.current += (rm() ? 0 : busy ? 2.2 : 0.35 + h.current * 0.9) * Math.min(dt, 0.05)
    g.current.rotation.y = spin.current
    const pulse = busy && !rm() ? 1 + Math.sin(st.clock.elapsedTime * 5) * 0.06 : 1
    inner.current.scale.setScalar(0.42 * pulse)
    const col = s === 'failed' ? '#FDA4AF' : s === 'partial' ? '#FCD34D' : s === 'done' ? '#A7F3D0' : busy ? '#F9A8D4' : '#C4B5FD'
    mat.current.emissive.lerp(new THREE.Color(col), 0.08)
    mat.current.color.lerp(new THREE.Color(col), 0.08)
  })
  return (
    <group scale={size}>
      <group ref={g}>
        <mesh scale={[0.62, 1.0, 0.62]}><octahedronGeometry args={[1, 0]} /><meshPhysicalMaterial color="#8B6BFF" roughness={0.1} clearcoat={1} transparent opacity={0.55} iridescence={1} iridescenceIOR={1.5} emissive="#7A5CFF" emissiveIntensity={0.35} depthWrite={false} /></mesh>
        <mesh ref={inner}><octahedronGeometry args={[1, 0]} /><meshStandardMaterial ref={mat} color="#C4B5FD" emissive="#C4B5FD" emissiveIntensity={1.6} toneMapped={false} /></mesh>
      </group>
    </group>
  )
}

// ---------- 5. 音频提取：银色麦克风 + 两侧声波 + 环绕轨道 ----------
let grilleTex: THREE.Texture | null = null
function grille() {
  if (grilleTex) return grilleTex
  const c = document.createElement('canvas'); c.width = 512; c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = '#E3DDFF'; g.fillRect(0, 0, 512, 256)
  g.fillStyle = '#2A2350'
  for (let row = 0; row < 3; row++) for (let col = 0; col < 16; col++) {
    const x = col * 32 + (row % 2 ? 16 : 0), y = 70 + row * 40
    g.beginPath(); g.roundRect(x + 4, y, 22, 14, 7); g.fill()
  }
  // 顶部细孔
  g.fillStyle = 'rgba(42,35,80,.35)'
  for (let y = 8; y < 56; y += 9) for (let x = (y % 2) * 4; x < 512; x += 9) { g.beginPath(); g.arc(x, y, 1.8, 0, Math.PI * 2); g.fill() }
  grilleTex = new THREE.CanvasTexture(c); grilleTex.colorSpace = THREE.SRGBColorSpace; grilleTex.anisotropy = 8
  return grilleTex
}

export function ExtractModel({ ix }: { ix?: IRef }) {
  const head = useRef<THREE.Group>(null!)
  const h = useHoverAmount(ix)
  const yoke = useMemo(() => new THREE.TorusGeometry(0.5, 0.045, 12, seg(48), Math.PI), [])
  useFrame(st => { head.current.rotation.y = rm() ? 0 : Math.sin(st.clock.elapsedTime * 0.6) * 0.15 + h.current * 0.2 })
  return (
    <group position={[0, 0.05, 0]}>
      <group ref={head} position={[0, 0.25, 0]}>
        {/* 网罩 */}
        <mesh position-y={0.32}><capsuleGeometry args={[0.36, 0.42, 12, seg(48)]} /><meshPhysicalMaterial map={grille()} metalness={0.7} roughness={0.25} clearcoat={1} iridescence={0.5} /></mesh>
        <mesh position-y={0.05}><cylinderGeometry args={[0.39, 0.39, 0.12, seg(48)]} /><Silver /></mesh>
        <mesh position-y={-0.12}><sphereGeometry args={[0.36, seg(40), seg(24), 0, Math.PI * 2, Math.PI / 2, Math.PI / 2]} /><Silver color="#CFC6FF" /></mesh>
        {/* U 形支架与旋钮 */}
        <mesh geometry={yoke} rotation-z={Math.PI} position-y={0.02}><Silver /></mesh>
        {[-1, 1].map(s => <mesh key={s} position={[s * 0.5, 0.02, 0]} rotation-z={Math.PI / 2}><cylinderGeometry args={[0.1, 0.1, 0.08, 24]} /><Silver color="#E9E4FF" /></mesh>)}
      </group>
      <mesh position-y={-0.55}><cylinderGeometry args={[0.07, 0.07, 0.55, 20]} /><Silver /></mesh>
      <mesh position-y={-0.85}><cylinderGeometry args={[0.26, 0.32, 0.1, seg(40)]} /><Silver color="#D9D0FF" /></mesh>
      <group position={[-0.78, 0.35, -0.1]}><EqBars n={4} ix={ix} base={0.42} /></group>
      <group position={[0.78, 0.35, -0.1]}><EqBars n={4} ix={ix} base={0.42} phase={2} /></group>
      <group position={[0, 0.1, 0]}>
        <OrbitRing rx={1.35} rz={0.6} tube={0.03} tilt={-0.25} ix={ix} spin={0.3} colors={['#8FD8FF', '#B48BFF', '#FF8BD8', '#8FD8FF']}>
          <mesh position={[-1.35, 0, 0]}><sphereGeometry args={[0.09, 24, 24]} /><Candy color="#DDE4FF" glow={0.4} /></mesh>
        </OrbitRing>
      </group>
      <Star position={[0.85, 0.95, 0]} r={0.16} color="#9BE7FF" />
      <Star position={[-0.75, 0.85, 0]} r={0.09} color="#FFB3E6" phase={1.6} />
      <Star position={[0.95, -0.35, 0.2]} r={0.1} color="#FFB3E6" phase={0.7} />
      <Pedestal ix={ix} y={-1.0} radius={1.15} />
    </group>
  )
}

// ---------- 6. 字幕生成：玻璃对话气泡 + CC 气泡 ----------
export function SubtitleModel({ ix }: { ix?: IRef }) {
  const h = useHoverAmount(ix, 4)
  const lines = [useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!), useRef<THREE.Mesh>(null!)]
  const cc = useRef<THREE.Group>(null!)
  const main = useMemo(() => extrude(roundRect(1.65, 1.1, 0.2, { x: -0.5, w: 0.3, d: 0.3, dx: -0.05 }), 0.16, 0.06), [])
  const back = useMemo(() => extrude(roundRect(1.4, 0.9, 0.18), 0.12, 0.05), [])
  const small = useMemo(() => extrude(roundRect(0.78, 0.56, 0.14, { x: 0.12, w: 0.18, d: 0.18, dx: 0.12 }), 0.12, 0.05), [])
  const c1 = useMemo(() => extrude(letterC(0.15, 0.06), 0.05, 0.02, 24), [])
  useFrame(st => {
    const t = st.clock.elapsedTime
    lines.forEach((l, i) => {
      const k = THREE.MathUtils.clamp(h.current * 1.8 - i * 0.35, 0, 1)
      const base = [1, 0.95, 0.62][i]
      l.current.scale.y = base * (0.55 + 0.45 * (rm() ? 1 : Math.max(k, 0.85 + Math.sin(t * 1.5 + i) * 0.15 * (1 - h.current))))
    })
    cc.current.position.y = -0.42 + (rm() ? 0 : Math.sin(t * 1.6) * 0.035) + h.current * 0.1
    cc.current.rotation.z = -0.06 + h.current * 0.1
  })
  return (
    <group position={[0, 0.1, 0]}>
      <mesh geometry={back} position={[0.35, 0.05, -0.25]}><Candy color="#7A5CFF" glow={0.35} /></mesh>
      <group position={[-0.12, 0.1, 0]} rotation-y={0.08}>
        <mesh geometry={main}><Candy color="#6F96FF" glow={0.35} /></mesh>
        {[0, 1, 2].map(i => (
          <group key={i} position={[0, 0.27 - i * 0.24, 0.12]}>
            <mesh position-x={-0.55}><sphereGeometry args={[0.075, 24, 24]} /><Candy color="#8B6BFF" glow={0.35} /></mesh>
            <mesh ref={lines[i]} position-x={0.12} rotation-z={Math.PI / 2}><capsuleGeometry args={[0.055, 0.92, 6, 16]} /><Candy color="#FFFFFF" glow={0.5} /></mesh>
          </group>
        ))}
      </group>
      <group ref={cc} position={[0.62, -0.42, 0.28]}>
        <mesh geometry={small}><Candy color="#B54BFF" glow={0.45} /></mesh>
        <mesh geometry={c1} position={[-0.17, 0, 0.1]}><Candy color="#FFFFFF" glow={0.6} /></mesh>
        <mesh geometry={c1} position={[0.17, 0, 0.1]}><Candy color="#FFFFFF" glow={0.6} /></mesh>
      </group>
      <Pedestal ix={ix} y={-1.08} radius={1.2} />
    </group>
  )
}

// ---------- 工作台「一份素材，多种操作」三张卡片的玻璃图标 ----------
/** AI 智能总结：叠放的玻璃视频卡片 */
export function FeatSummaryModel({ ix }: { ix?: IRef }) {
  const h = useHoverAmount(ix)
  const cards = [useRef<THREE.Group>(null!), useRef<THREE.Group>(null!), useRef<THREE.Group>(null!)]
  const tri = useMemo(() => extrude(roundedTriangle(0.5, 0.08), 0.06, 0.03), [])
  useFrame(st => {
    const t = st.clock.elapsedTime
    cards.forEach((c, i) => {
      const spread = 0.22 + h.current * 0.12
      c.current.position.set((i - 1) * spread * 0.9, (1 - i) * 0.08 + (rm() ? 0 : Math.sin(t * 1.3 + i) * 0.025), (i - 1) * spread)
    })
  })
  const colors = ['#5B6CFF', '#7A6CF0', '#8E7CFF']
  return (
    <group rotation={[0.12, -0.45, 0]}>
      {cards.map((c, i) => (
        <group key={i} ref={c}>
          <RoundedBox args={[1.25, 1.45, 0.1]} radius={0.12} smoothness={5}><Candy color={colors[i]} glow={0.35 + i * 0.08} transmission={0.4} /></RoundedBox>
          {i === 2 && <mesh geometry={tri} position={[0.04, 0, 0.1]}><Candy color="#F4F0FF" glow={0.5} /></mesh>}
        </group>
      ))}
    </group>
  )
}

/** 高清视频下载：玻璃托盘 + 下落箭头 */
export function FeatDownloadModel({ ix }: { ix?: IRef }) {
  const h = useHoverAmount(ix)
  const arrow = useRef<THREE.Mesh>(null!)
  const arrowGeo = useMemo(() => {
    const s = new THREE.Shape()
    s.moveTo(-0.16, 0.6); s.lineTo(0.16, 0.6); s.lineTo(0.16, 0.05); s.lineTo(0.4, 0.05); s.lineTo(0, -0.42); s.lineTo(-0.4, 0.05); s.lineTo(-0.16, 0.05); s.closePath()
    return extrude(s, 0.22, 0.06)
  }, [])
  const tray = useMemo(() => {
    const outer = roundRect(1.9, 1.3, 0.22)
    const hole = roundRect(1.45, 0.85, 0.14)
    outer.holes.push(new THREE.Path(hole.getPoints(24)))
    const g = new THREE.ExtrudeGeometry(outer, { depth: 0.34, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 4, curveSegments: 16 })
    g.center(); g.rotateX(-Math.PI / 2)
    return g
  }, [])
  useFrame(st => {
    const t = st.clock.elapsedTime
    arrow.current.position.y = 0.55 - (rm() ? 0 : (Math.sin(t * 2) * 0.5 + 0.5) * (0.08 + h.current * 0.2))
  })
  return (
    <group rotation={[0.35, -0.35, 0]} position={[0, -0.05, 0]}>
      <mesh geometry={tray} position-y={-0.45}><Candy color="#7A8CFF" glow={0.3} transmission={0.5} /></mesh>
      <mesh position-y={-0.58} rotation-x={-Math.PI / 2}><planeGeometry args={[1.5, 0.9]} /><Glow color="#8FB8FF" intensity={0.8} /></mesh>
      <mesh ref={arrow} geometry={arrowGeo} position-y={0.55}><Candy color="#8E7CFF" glow={0.45} transmission={0.3} /></mesh>
    </group>
  )
}

/** 音视频格式转换：双向渐变循环箭头（无底座版本） */
export function FeatConvertModel({ ix }: { ix?: IRef }) {
  const h = useHoverAmount(ix, 3.5)
  const ring = useRef<THREE.Group>(null!)
  const spin = useRef(0)
  useFrame((_, dt) => {
    spin.current += (rm() ? 0 : 0.15 + h.current * 2) * Math.min(dt, 0.05)
    ring.current.rotation.z = -spin.current
  })
  return (
    <group rotation={[0.15, -0.3, 0]} scale={1.05}>
      <group ref={ring}>
        <ArrowArc a0={Math.PI * 0.95} a1={Math.PI * 0.18} colors={['#4F6BFF', '#5BA8FF', '#7FD8FF']} />
        <ArrowArc a0={Math.PI * 1.95} a1={Math.PI * 1.18} colors={['#7FD8FF', '#5B8CFF', '#4F6BFF']} />
      </group>
      <RoundedBox args={[0.8, 0.95, 0.12]} radius={0.1} position={[0.35, 0.3, -0.35]}><Candy color="#8E7CFF" glow={0.3} transmission={0.5} /></RoundedBox>
    </group>
  )
}

export const MODELS = {
  featSummary: FeatSummaryModel,
  featDownload: FeatDownloadModel,
  featConvert: FeatConvertModel,
  video: VideoDownloadModel,
  convert: ConvertModel,
  music: MusicModel,
  summary: SummaryModel,
  extract: ExtractModel,
  subtitle: SubtitleModel,
} as const
export type ModelKey = keyof typeof MODELS
