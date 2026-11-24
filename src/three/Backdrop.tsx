// 背景：缓慢流动的丝绸光带 + 玻璃气泡（独立画布，位于页面内容之后）
import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Environment, Lightformer } from '@react-three/drei'
import * as THREE from 'three'
import { usePrefs, effectiveQuality, reduceMotionOn, getPrefs } from '../lib/prefs'

const SEG = 180

/** 丝带：沿曲线生成带扭转的条带，每帧做波动并重算法线 */
function Ribbon({ points, width, colors, speed = 0.25, phase = 0, twist = 1.6, wave = 0.35, opacity = 0.9 }: {
  points: [number, number, number][]; width: number; colors: string[]; speed?: number; phase?: number; twist?: number; wave?: number; opacity?: number
}) {
  const curve = useMemo(() => new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), [points])
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const pos = new Float32Array((SEG + 1) * 2 * 3)
    const col = new Float32Array((SEG + 1) * 2 * 3)
    const idx: number[] = []
    const cs = colors.map(c => new THREE.Color(c))
    const c = new THREE.Color()
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG, k = t * (cs.length - 1), a = Math.min(Math.floor(k), cs.length - 2)
      c.copy(cs[a]).lerp(cs[a + 1], k - a)
      col.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6)
      if (i < SEG) { const v = i * 2; idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2) }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.setIndex(idx)
    return g
  }, [colors])
  const frames = useMemo(() => curve.computeFrenetFrames(SEG, false), [curve])
  const p = new THREE.Vector3(), side = new THREE.Vector3(), off = new THREE.Vector3()
  const update = (time: number) => {
    const arr = geo.attributes.position.array as Float32Array
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG
      curve.getPointAt(t, p)
      const n = frames.normals[i], b = frames.binormals[i]
      const w = Math.sin(t * 7 + time * speed * 3 + phase) * wave
      off.copy(n).multiplyScalar(w)
      const ang = t * Math.PI * twist + Math.sin(time * speed + phase + t * 3) * 0.6
      side.copy(n).multiplyScalar(Math.cos(ang)).addScaledVector(b, Math.sin(ang)).multiplyScalar(width * (0.55 + 0.45 * Math.sin(Math.PI * t)) / 2)
      arr.set([p.x + off.x + side.x, p.y + off.y + side.y, p.z + off.z + side.z, p.x + off.x - side.x, p.y + off.y - side.y, p.z + off.z - side.z], i * 6)
    }
    geo.attributes.position.needsUpdate = true
    geo.computeVertexNormals()
  }
  useMemo(() => update(0), [geo])
  useFrame(st => { if (!reduceMotionOn(getPrefs())) update(st.clock.elapsedTime) })
  return (
    <mesh geometry={geo}>
      <meshPhysicalMaterial vertexColors side={THREE.DoubleSide} roughness={0.18} metalness={0.25} clearcoat={1} clearcoatRoughness={0.08}
        iridescence={1} iridescenceIOR={1.45} iridescenceThicknessRange={[120, 680]} sheen={0.6} sheenColor="#C9B8FF" transparent opacity={opacity} />
    </mesh>
  )
}

function Bubble({ position, r, hue, drift = 0.15, seed = 0 }: { position: [number, number, number]; r: number; hue: string; drift?: number; seed?: number }) {
  const m = useRef<THREE.Mesh>(null!)
  useFrame(st => {
    if (reduceMotionOn(getPrefs())) return
    const t = st.clock.elapsedTime * 0.3 + seed
    m.current.position.set(position[0] + Math.sin(t) * drift, position[1] + Math.cos(t * 1.3) * drift, position[2])
  })
  return (
    <mesh ref={m} position={position}>
      <sphereGeometry args={[r, 64, 64]} />
      <meshPhysicalMaterial color={hue} roughness={0.05} metalness={0} clearcoat={1} iridescence={1} iridescenceIOR={1.3} iridescenceThicknessRange={[200, 700]}
        transparent opacity={0.28} emissive={hue} emissiveIntensity={0.06} depthWrite={false} />
    </mesh>
  )
}

/** 镜头随指针轻微视差 */
function Parallax() {
  const { camera } = useThree()
  const target = useRef({ x: 0, y: 0 })
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      target.current.x = e.clientX / innerWidth * 2 - 1
      target.current.y = e.clientY / innerHeight * 2 - 1
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    return () => window.removeEventListener('pointermove', onPointerMove)
  }, [])
  useFrame((_, dt) => {
    if (reduceMotionOn(getPrefs())) return
    camera.position.x = THREE.MathUtils.damp(camera.position.x, target.current.x * 0.35, 2, dt)
    camera.position.y = THREE.MathUtils.damp(camera.position.y, -target.current.y * 0.25, 2, dt)
    camera.lookAt(0, 0, 0)
  })
  return null
}

function Scene({ low }: { low: boolean }) {
  const { viewport } = useThree()
  const W = viewport.width / 2, H = viewport.height / 2
  return (
    <>
      <ambientLight intensity={0.25} />
      <directionalLight position={[4, 6, 5]} intensity={1.6} color="#D8D0FF" />
      <pointLight position={[-6, -3, 4]} intensity={18} color="#5B8CFF" distance={20} />
      <pointLight position={[7, 5, 3]} intensity={18} color="#B46BFF" distance={20} />
      <Environment resolution={64} frames={1}>
        <Lightformer form="rect" intensity={2} position={[0, 5, 3]} scale={[10, 3, 1]} rotation-x={Math.PI / 2} color="#E6DEFF" />
        <Lightformer form="ring" intensity={2.4} position={[-6, 0, 2]} scale={4} color="#6FA8FF" />
        <Lightformer form="ring" intensity={2.4} position={[6, 1, 2]} scale={4} color="#C08BFF" />
        <mesh scale={40}><sphereGeometry /><meshBasicMaterial color="#1B1846" side={THREE.BackSide} /></mesh>
      </Environment>
      <Parallax />
      {/* 右上角大光带（参考图主视觉） */}
      <Ribbon points={[[W * 0.35, H + 1.5, -2], [W * 0.75, H * 0.55, -1], [W + 0.6, H * 0.05, -1.5], [W * 0.82, -H * 0.45, -3], [W + 1.5, -H * 0.9, -2]]}
        width={2.4} colors={['#3A47A8', '#6660D0', '#B3ABF2', '#5B76D6']} phase={0} opacity={0.78} />
      <Ribbon points={[[W * 0.55, H + 1, -3], [W * 0.95, H * 0.35, -2.2], [W * 0.7, -H * 0.2, -2.8], [W + 1, -H * 0.8, -3]]}
        width={1.3} colors={['#8A7BE0', '#5A55C0', '#7E9BE6']} phase={2} speed={0.3} opacity={0.55} />
      {/* 左下角光带 */}
      <Ribbon points={[[-W - 1.5, H * 0.05, -2.5], [-W * 0.85, -H * 0.4, -2], [-W * 0.75, -H * 0.85, -2.6], [-W * 0.5, -H - 1.5, -3]]}
        width={1.8} colors={['#3A47A8', '#6E66D8', '#AFA6F0']} phase={4} speed={0.22} opacity={0.7} />
      {!low && <Ribbon points={[[-W - 1, H * 0.6, -4], [-W * 0.55, H * 0.25, -3.5], [-W * 0.2, H * 0.55, -4.5]]} width={0.9} colors={['#6FA8FF', '#B48BFF']} phase={1} opacity={0.5} />}
      <Bubble position={[-W * 0.62, H * 0.18, -1]} r={1.15} hue="#8FB8FF" seed={1} />
      <Bubble position={[W * 0.55, -H * 0.7, -1.5]} r={0.7} hue="#C9B8FF" seed={3} />
      {!low && <Bubble position={[-W * 0.05, H * 0.85, -3]} r={0.45} hue="#B48BFF" seed={5} />}
    </>
  )
}

export function Backdrop() {
  const prefs = usePrefs()
  const q = effectiveQuality(prefs)
  if (q === 'off') return null
  return (
    <Canvas
      style={{ position: 'fixed', inset: 0, zIndex: -2, pointerEvents: 'none' }}
      dpr={q === 'high' ? [1, 1.5] : 1}
      camera={{ position: [0, 0, 8], fov: 45 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      frameloop={reduceMotionOn(prefs) ? 'demand' : 'always'}
      onCreated={({ gl }) => { gl.toneMapping = THREE.NeutralToneMapping }}
    >
      <Scene low={q === 'low'} />
    </Canvas>
  )
}
