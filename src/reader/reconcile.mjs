import { indexCards, printText } from '../manuscript/edition.mjs'

// 前后文窗口长度，与 readSelection 记录的 before/after 保持一致
export const contextWindow = 20

// 含混匹配的判定门槛：多个候选的置信度并列或都过低时，不自动跟随
const confidenceFloor = 0.24

function overlap(leftStart, leftEnd, rightStart, rightEnd) {
  return Math.min(leftEnd, rightEnd) - Math.max(leftStart, rightStart)
}

// 记录一次匹配的可信度：原位命中优先，再用前后文与重叠量区分重复出现
function scoreCandidate(text, candidate, quote) {
  const before = text.slice(Math.max(0, candidate.start - contextWindow), candidate.start)
  const after = text.slice(candidate.end, candidate.end + contextWindow)
  let score = 0
  if (candidate.start === quote.start) score += 0.5
  if (quote.before && before === quote.before) score += 0.25
  if (quote.after && after === quote.after) score += 0.25
  score += Math.max(0, Math.min(0.2, overlap(candidate.start, candidate.end, quote.start, quote.end) /
    Math.max(1, quote.end - quote.start)))
  return score
}

function findOccurrences(text, excerpt) {
  const found = []
  let at = text.indexOf(excerpt)
  while (at !== -1) {
    found.push({ start: at, end: at + excerpt.length })
    at = text.indexOf(excerpt, at + 1)
  }
  return found
}

function locate(quote, text) {
  const occurrences = findOccurrences(text, quote.text)
  if (!occurrences.length) return null
  // 摘录只出现一次即无含混，直接跟随；多次出现才需要置信度区分
  if (occurrences.length === 1) return occurrences[0]
  const scored = occurrences.map(candidate => ({
    ...candidate,
    score: scoreCandidate(text, candidate, quote)
  })).sort((left, right) => right.score - left.score)
  const [best, second] = scored
  if (best.score < confidenceFloor) return null
  if (second && second.score === best.score && best.start !== quote.start) return null
  return { start: best.start, end: best.end }
}

/**
 * 把暂存选区/引文核对到新校样。
 * 仍能唯一确认同一处文字时返回 follow（位置随文字移动，方向保留）；
 * 卡片撤件、文字改写或匹配含混时返回对应结束原因，原摘录与出处保留在返回值中。
 */
export function reconcileQuote(quote, beforeEdition, afterEdition) {
  const base = {
    id: quote.id,
    title: quote.title,
    revision: quote.revision,
    backward: quote.backward === true,
    text: quote.text,
    before: quote.before ?? '',
    after: quote.after ?? '',
    start: quote.start,
    end: quote.end
  }
  const afterCards = indexCards(afterEdition)
  const next = afterCards.get(quote.id)
  if (!next) return { ...base, status: 'ended', reason: 'removed' }

  const beforeCards = indexCards(beforeEdition)
  const previous = beforeCards.get(quote.id)
  const nextText = printText(next.card)
  if (previous && printText(previous.card) === nextText) {
    return { ...base, status: 'follow', start: quote.start, end: quote.end }
  }

  const found = locate(base, nextText)
  if (found) {
    return { ...base, status: 'follow', start: found.start, end: found.end }
  }

  // 原摘录在新稿中已不存在 → 原文被改写；仍存在但无法唯一确认 → 选区含混
  const reason = nextText.includes(quote.text) ? 'ambiguous' : 'rewritten'
  return { ...base, status: 'ended', reason }
}

export const quoteReasonLabels = Object.freeze({
  rewritten: '原文已改写',
  ambiguous: '选区含混，无法确认同一处',
  removed: '原展签已撤件'
})

export const quoteStatusLabels = Object.freeze({
  follow: '可交接',
  ended: '须复核'
})

/**
 * 版面更新后核对原生选区：能确认同一处文字时返回新书签（含方向），
 * 含混、改写或撤件时返回 null，由调用方让选区清楚结束。
 */
export function reconcileSelection(bookmark, beforeEdition, afterEdition) {
  if (!bookmark) return null
  const quote = {
    id: bookmark.id,
    title: bookmark.id,
    revision: beforeEdition.revision,
    start: bookmark.start,
    end: bookmark.end,
    text: bookmark.text,
    before: bookmark.before ?? '',
    after: bookmark.after ?? '',
    backward: bookmark.backward === true
  }
  const result = reconcileQuote(quote, beforeEdition, afterEdition)
  if (result.status !== 'follow') return null
  return {
    id: result.id,
    start: result.start,
    end: result.end,
    backward: result.backward
  }
}

// 在已渲染的 [data-copy] 段落内，把纯文本偏移换算为 (节点, 偏移)
function pointAtOffset(copy, target) {
  const walker = copy.ownerDocument.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
  let remaining = target
  let node = walker.nextNode()
  while (node) {
    const length = node.data.length
    if (remaining <= length) return { node, offset: remaining }
    remaining -= length
    node = walker.nextNode()
  }
  const last = copy.lastChild
  return { node: last, offset: last.nodeType === 3 ? last.data.length : 0 }
}

/**
 * 更新前捕获原生选区；返回的书签可在新 DOM 上恢复，含选取方向。
 */
export function captureSelection(surface) {
  const document = surface.ownerDocument
  const selection = document.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const enclosingCopy = node => {
    const element = node?.nodeType === 1 ? node : node?.parentElement
    const found = element?.closest('[data-copy]')
    return found && surface.contains(found) ? found : null
  }
  const copy = enclosingCopy(range.startContainer)
  const endCopy = enclosingCopy(range.endContainer)
  if (!copy || endCopy !== copy) return null
  const measure = document.createRange()
  measure.selectNodeContents(copy)
  measure.setEnd(range.startContainer, range.startOffset)
  const start = measure.toString().length
  measure.setEnd(range.endContainer, range.endOffset)
  const end = measure.toString().length
  if (end <= start) return null
  const text = copy.textContent
  const backward = selection.anchorNode === range.endContainer &&
    selection.anchorOffset === range.endOffset
  return {
    id: copy.closest('[data-card]').dataset.card,
    start,
    end,
    text: range.toString(),
    before: text.slice(Math.max(0, start - contextWindow), start),
    after: text.slice(end, end + contextWindow),
    backward
  }
}

/**
 * 按核对后的偏移在新校样上恢复选区；目标不存在或含混时清楚地不恢复。
 */
export function restoreSelection(surface, bookmark) {
  if (!bookmark) return false
  const card = surface.querySelector('[data-card="' + CSS.escape(bookmark.id) + '"]')
  const copy = card?.querySelector('[data-copy]')
  if (!copy) return false
  const length = copy.textContent.length
  if (!Number.isInteger(bookmark.start) || !Number.isInteger(bookmark.end) ||
      bookmark.start < 0 || bookmark.end > length || bookmark.end <= bookmark.start) {
    return false
  }
  const document = surface.ownerDocument
  const anchor = pointAtOffset(copy, bookmark.backward ? bookmark.end : bookmark.start)
  const focus = pointAtOffset(copy, bookmark.backward ? bookmark.start : bookmark.end)
  const selection = document.getSelection()
  selection.removeAllRanges()
  try {
    selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset)
  } catch {
    return false
  }
  const range = selection.rangeCount ? selection.getRangeAt(0) : null
  return Boolean(range && !range.collapsed && surface.contains(range.startContainer))
}
