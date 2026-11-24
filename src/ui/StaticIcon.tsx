// 关闭 3D / 无 WebGL 时的静态图：由站内 3D 模型离线渲染的高清透明图（public/art）
const MAP: Record<string, string> = { hero: 'summary' }
export function StaticIcon({ kind }: { kind: string }) {
  const name = MAP[kind] || kind
  return <img src={`/art/${name}.webp`} alt="" draggable={false} className="h-full w-full object-contain" style={{ animation: 'floaty 5s ease-in-out infinite' }} />
}
