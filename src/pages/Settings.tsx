import { useHealth } from '../lib/api'
import { LlmSettings } from './LlmSettings'
import { AsrSettings } from './AsrSettings'
import { MarkdownExportSettings } from './MarkdownExportSettings'
import { LANGS } from '../lib/format'
import { usePrefs, setPrefs, device, effectiveQuality, type Quality } from '../lib/prefs'
import { Check, Section } from '../ui/bits'

function Row({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
      <div className="min-w-0"><div className="text-sm font-medium">{title}</div>{sub && <div className="mt-0.5 text-xs text-ink-3">{sub}</div>}</div>
      {children}
    </div>
  )
}

export default function Settings() {
  const p = usePrefs()
  const h = useHealth()
  const eff = effectiveQuality(p)
  return (
    <div className="mx-auto max-w-[860px] px-5 pb-24 pt-32 md:px-8">
      <h1 className="text-glow text-[34px] font-bold tracking-tight text-white">设置</h1>
      <Section title="文档导出" className="mt-8">
        <MarkdownExportSettings />
      </Section>

      <Section title="视觉与动效" className="mt-10">
        <div className="panel divide-y divide-ink/5">
          <Row title="3D 画质" sub={`当前生效：${eff === 'high' ? '高（真实透射材质）' : eff === 'low' ? '低（简化材质与粒子）' : '静态预览'}${!device.webgl ? ' · 浏览器不支持 WebGL' : device.lowPower ? ' · 检测为低性能设备' : ''}`}>
            <div className="seg">{(['auto', 'high', 'low', 'off'] as Quality[]).map(q => <button key={q} data-on={p.quality === q} onClick={() => setPrefs({ quality: q })}>{{ auto: '自动', high: '高', low: '低', off: '关闭' }[q]}</button>)}</div>
          </Row>
          <Row title="减少动态效果" sub="关闭漂浮、旋转与弹性动画；跟随系统时读取系统设置">
            <div className="seg">{(['system', 'on', 'off'] as const).map(v => <button key={v} data-on={p.reduceMotion === v} onClick={() => setPrefs({ reduceMotion: v })}>{{ system: '跟随系统', on: '开启', off: '关闭' }[v]}</button>)}</div>
          </Row>
        </div>
      </Section>

      <Section title="AI 模型" sub="AI 总结与问答可接入各大模型服务" className="mt-8">
        <div className="panel overflow-hidden"><LlmSettings /></div>
      </Section>

      <Section title="语音识别" sub="无字幕素材转写为带时间轴的原文" className="mt-8">
        <div className="panel overflow-hidden"><AsrSettings /></div>
      </Section>

      <Section title="AI 总结" className="mt-8">
        <div className="panel divide-y divide-ink/5">
          <Row title="默认摘要输出语言" sub="原文语言自动识别">
            <select className="field !w-44" value={p.summaryLang} onChange={e => setPrefs({ summaryLang: e.target.value })}>{LANGS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}</select>
          </Row>
        </div>
      </Section>

      <Section title="服务能力" sub="由服务端实时检测，配置见项目 .env" className="mt-8">
        <div className="panel grid gap-3 p-5 sm:grid-cols-2">
          {!h ? <div className="text-sm text-ink-3">检测中…</div> : (
            <>
              <Check ok={h.ffmpeg && h.ffprobe}>FFmpeg 转换引擎</Check>
              <Check ok={h.llmReady}>生成模型 {h.llmReady ? h.llmLabel : '（在上方配置）'}</Check>
              <Check ok={h.ytdlp}>YouTube / Bilibili 解析（yt-dlp）</Check>
              <Check ok={h.douyinProvider}>抖音解析供应商（DOUYIN_PARSER_URL）</Check>
              <Check ok={h.asr}>语音识别：{h.asrLabel}</Check>
              <Check ok>上传上限 {h.maxUploadMB} MB · 时长 ≤ {h.maxDurationMin} 分钟</Check>
              <Check ok>产物保留 {h.fileTtlHours} 小时</Check>
            </>
          )}
        </div>
      </Section>

      <Section title="账户" className="mt-8">
        <div className="panel px-5 py-4 text-sm text-ink-2">当前为访客模式：素材与结果按浏览器隔离保存。登录与积分体系待接入。</div>
      </Section>
    </div>
  )
}
