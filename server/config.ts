import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import ffmpegStatic from 'ffmpeg-static'
// @ts-ignore 无类型声明
import ffprobeStatic from 'ffprobe-static'

try { (process as any).loadEnvFile?.('.env') } catch { /* 没有 .env 时忽略 */ }

export const ROOT = process.cwd()
export const DATA = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'))
export const FILES_DIR = path.join(DATA, 'files')
export const UPLOAD_DIR = path.join(DATA, 'uploads')
export const TMP_DIR = path.join(DATA, 'tmp')
for (const d of [DATA, FILES_DIR, UPLOAD_DIR, TMP_DIR]) fs.mkdirSync(d, { recursive: true })

function which(cmd: string): string | null {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'pipe' }).toString()
    return out.split(/\r?\n/)[0].trim() || null
  } catch { return null }
}

export const FFMPEG = process.env.FFMPEG_PATH || (ffmpegStatic as unknown as string) || which('ffmpeg') || ''
export const FFPROBE = process.env.FFPROBE_PATH || ffprobeStatic?.path || which('ffprobe') || ''
/** yt-dlp 路径：未找到时每 30 秒重新检测一次，安装后无需重启服务 */
let ytdlpPath = process.env.YTDLP_PATH || which('yt-dlp') || ''
let ytdlpCheckedAt = Date.now()
export function ytdlp(): string {
  if (!ytdlpPath && Date.now() - ytdlpCheckedAt > 30_000) { ytdlpCheckedAt = Date.now(); ytdlpPath = which('yt-dlp') || '' }
  return ytdlpPath
}
/** 抖音解析供应商地址模板，{url} 会被替换为编码后的分享链接（如 BugPk 接口） */
export const DOUYIN_PARSER_URL = process.env.DOUYIN_PARSER_URL || ''
export const PORT = Number(process.env.API_PORT || 8787)
export const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 2048)
export const MAX_DURATION_MIN = Number(process.env.MAX_DURATION_MIN || 240)
export const FILE_TTL_HOURS = Number(process.env.FILE_TTL_HOURS || 72)
export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5'
export const claudeConfigured = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)

export const exists = (p?: string | null) => !!p && fs.existsSync(p)
