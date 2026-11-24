import { constants } from 'node:fs'
import { access, copyFile, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DATA } from './config.ts'
import { MediaError } from './media.ts'
import { markdownFilename } from '../shared/markdown-export.ts'

const settingsFile = path.join(DATA, 'markdown-export.json')

export async function getMarkdownDirectory(): Promise<string> {
  try {
    return JSON.parse(await readFile(settingsFile, 'utf8')).directory
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

export async function setMarkdownDirectory(input: string) {
  const entered = input.trim()
  const expanded = entered === '~' ? os.homedir()
    : entered.startsWith('~/') ? path.join(os.homedir(), entered.slice(2)) : entered
  if (expanded && !path.isAbsolute(expanded)) {
    throw new MediaError('EXPORT_PATH', '请输入文件夹的绝对路径，也可以使用 ~/ 开头的路径。')
  }
  let directory = ''
  if (expanded) {
    try {
      directory = await realpath(expanded)
      if (!(await stat(directory)).isDirectory()) throw new Error('Expected a directory')
      await access(directory, constants.W_OK | constants.X_OK)
    } catch {
      throw new MediaError('EXPORT_PATH', '请选择一个已存在且可写入的文件夹。')
    }
  }
  const temporary = await mkdtemp(path.join(DATA, '.markdown-'))
  try {
    const file = path.join(temporary, 'settings.json')
    await writeFile(file, JSON.stringify({ directory }), { mode: 0o600 })
    await rename(file, settingsFile)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
  return directory
}

export async function writeMarkdown(title: string, markdown: string) {
  const directory = await getMarkdownDirectory()
  if (!directory) return { saved: false as const }
  const base = markdownFilename(title).slice(0, -3)
  try {
    const temporary = await mkdtemp(path.join(directory, '.mediaflow-'))
    try {
      const file = path.join(temporary, 'export.md')
      await writeFile(file, markdown, { encoding: 'utf8', mode: 0o600 })
      for (let number = 1; number <= 1000; number++) {
        const name = number === 1 ? `${base}.md` : `${base} (${number}).md`
        try {
          await copyFile(file, path.join(directory, name), constants.COPYFILE_EXCL)
          return { saved: true as const, name }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      }
      throw new MediaError('EXPORT_NAME', '同名文件过多，请修改标题后重试。')
    } finally {
      await rm(temporary, { recursive: true, force: true })
    }
  } catch (error) {
    if (error instanceof MediaError) throw error
    throw new MediaError('EXPORT_WRITE', '无法保存 Markdown，请检查导出文件夹是否存在且可写入。')
  }
}
