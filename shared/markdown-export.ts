export function markdownFilename(title: string) {
  const clean = title.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ').trim()
  const stem = [...clean].slice(0, 55).join('').replace(/^[. ]+|[. ]+$/g, '') || 'MediaFlow'
  const reserved = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(stem)
  return `${reserved ? '_' : ''}${stem}.md`
}
