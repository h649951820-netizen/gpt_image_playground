import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ratio = '[1-9]\\d{0,2}\\s*:\\s*[1-9]\\d{0,2}'
const target = '(?:' + ratio + '|正方形|方图|square)'
const change = '(?:改成|改为|换成|换为|转成|转为|转换成|转换为|调整到|调整为|调整成|设置为|设为|调为|调成|变成|变为|扩(?:图|展)?(?:成|为|到)|补(?:成|为)|裁(?:剪|切)?(?:成|为|到)|输出(?:成|为)?)'
const frameCue = /画幅|画布|宽高比|长宽比|图(?:片|像)?(?:的)?(?:比例|尺寸|宽高)|(?:这张|原)(?:图|照片)|aspect\s+ratio|canvas|image|photo|frame|\boutput\b/i
const chineseTarget = new RegExp(change + '\\s*(' + target + ')', 'giu')
const englishTarget = new RegExp('\\b(?:to|into|as|at)\\s*(?:a\\s+)?(' + target + ')|\\boutput\\s*(?:aspect\\s+ratio|format)?\\s*[:=]?\\s*(?:a\\s+)?(' + target + ')', 'giu')
const frameOnly = new RegExp('^(?:请(?:帮我|你)?)?(?:只|仅|再)?(?:把|将)?(?:这张|该)?(?:原图|图像|照片|图片|图)?的?(?:输出)?(?:画幅|画布|宽高比|长宽比|比例|尺寸)?(?:从)?(?:' + ratio + '(?:的?比例)?)?(?:居中)?' + change + target + '(?:的)?(?:正方形|方图|尺寸|画幅|比例|图片|画布)?$', 'iu')
const preserveOnly = /^(?:(?:只|仅)?(?:补画布|补边|扩展画布|扩画布)(?:并(?:保留|保持).*)?|(?:保留|保持).+|(?:原图|图中).+(?:保留|不变)|(?:不要|别)(?:裁剪|裁切|拉伸|改变).*|(?:请)?(?:把|将)?(?:改好(?:的)?|处理好(?:的)?)?(?:图|图片|成图)(?:直接)?(?:发|给|返回)(?:给)?我?)$/u
const script = fileURLToPath(new URL('./local-image-frame.py', import.meta.url))

export function splitLocalEditPrompt(prompt) {
  const found = prompt.match(/^原始要求\s*[：:]\s*([\s\S]*?)\r?\n\s*\r?\n编辑说明\s*[：:]\s*([\s\S]+)$/u)
  return found ? { original: found[1].trim(), edit: found[2].trim() } : { original: prompt, edit: prompt }
}

export function requestedFrame(prompt) {
  const clauses = splitLocalEditPrompt(prompt).original.normalize('NFKC').split(/[，,。；;！!\n]+/u)
    .map((part) => part.trim()).filter(Boolean)
  let matchResult
  for (const clause of clauses) {
    if (!frameCue.test(clause) && !frameOnly.test(clause.replace(/\s+/gu, ''))
      && (clause.match(new RegExp(ratio, 'gu')) ?? []).length < 2) continue
    for (const pattern of [chineseTarget, englishTarget]) {
      for (const match of clause.matchAll(pattern)) {
        const before = clause.slice(0, match.index)
        if (/(?:不要|无需|不必|别|而非|而不是|do not|never)\s*.{0,16}$/iu.test(before)) continue
        matchResult = { value: match[1] ?? match[2], clause }
      }
    }
  }
  if (!matchResult) return null
  const { value, clause } = matchResult
  const pair = value.match(/^(\d+)\s*:\s*(\d+)$/u)
  let width = pair ? Number(pair[1]) : 1
  let height = pair ? Number(pair[2]) : 1
  let divisor = width
  for (let rest = height; rest; ) {
    const next = divisor % rest
    divisor = rest
    rest = next
  }
  width /= divisor
  height /= divisor
  const crop = /(?:裁成|裁为|裁切为|裁剪为|裁剪到|crop\s+to)/iu.test(clause)
    || clauses.some((part) => /^(?:请)?(?:居中)?(?:裁剪|裁切)(?:多余)?(?:边缘|画面)?$/u.test(part))
  const only = clauses.every((part) => {
    const compact = part.replace(/\s+/gu, '')
    return !/扩图|补全背景|延展背景|生成边缘|同时|另外|还要|然后|接着|并(?!保留|保持)|但|和(?:把|将|改|换|翻|替|去|加|移|重)/u.test(compact)
      && (frameOnly.test(compact) || preserveOnly.test(compact))
  })
  return { width, height, mode: crop ? 'crop' : 'expand', only }
}

export function pngMatchesFrame(data, frame) {
  if (data.length < 24 || data.toString('hex', 0, 8) !== '89504e470d0a1a0a' || data.toString('ascii', 12, 16) !== 'IHDR') return false
  return data.readUInt32BE(16) * frame.height === data.readUInt32BE(20) * frame.width
}

export function adjustImageFrame(data, frame) {
  if (pngMatchesFrame(data, frame)) return Promise.resolve(data)
  return new Promise((resolve, reject) => {
    const process = spawn('/usr/bin/python3', [script, String(frame.width), String(frame.height), frame.mode], { stdio: ['pipe', 'pipe', 'pipe'] })
    const chunks = []
    let size = 0
    let detail = ''
    const timer = setTimeout(() => {
      process.kill()
      reject(new Error('画布处理超时'))
    }, 30000)
    process.stdout.on('data', (chunk) => {
      size += chunk.length
      if (size > 24 * 1024 * 1024) process.kill()
      else chunks.push(chunk)
    })
    process.stderr.on('data', (chunk) => { detail = (detail + chunk.toString('utf8')).slice(0, 260) })
    process.stdin.on('error', () => {})
    process.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    process.once('close', (code) => {
      clearTimeout(timer)
      const png = Buffer.concat(chunks)
      if (code === 0 && pngMatchesFrame(png, frame)) resolve(png)
      else reject(new Error(detail.trim() || '返图没有达到目标画幅或文件过大'))
    })
    process.stdin.end(data)
  })
}
