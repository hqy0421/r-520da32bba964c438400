import assert from 'node:assert/strict'
import test from 'node:test'
import { baseEdition, revisions } from '../samples/tidal.mjs'
import { findCard, printText, readEdition } from '../src/manuscript/edition.mjs'
import { prepareRevision } from '../src/manuscript/revision.mjs'
import { reconcileQuote, reconcileSelection } from '../src/reader/reconcile.mjs'
import { quotation } from '../src/delivery/documents.mjs'

const opening = readEdition(baseEdition)
const batchById = Object.fromEntries(revisions.map(batch => [batch.id, batch]))

function coordinatesQuote(edition, excerpt = '潮线以三号标尺为准') {
  const card = findCard(edition, 'coordinates').card
  const text = printText(card)
  const start = text.indexOf(excerpt)
  const end = start + excerpt.length
  return {
    id: 'coordinates',
    title: card.title,
    revision: edition.revision,
    start,
    end,
    text: text.slice(start, end),
    before: text.slice(Math.max(0, start - 20), start),
    after: text.slice(end, end + 20),
    backward: true
  }
}

test('unchanged text keeps the quote followable at the same offsets with direction preserved', () => {
  const quote = coordinatesQuote(opening)
  const next = prepareRevision(opening, batchById['restamp'])
  const result = reconcileQuote(quote, opening, next)
  assert.equal(result.status, 'follow')
  assert.equal(result.start, quote.start)
  assert.equal(result.end, quote.end)
  assert.equal(result.backward, true)
  assert.equal(result.text, quote.text)
})

test('an unchanged excerpt that shifts inside a rewritten card follows to its new offsets', () => {
  const quote = coordinatesQuote(opening, '，超过标尺覆盖范围的读数另列。')
  const next = prepareRevision(opening, batchById['quote-copy'])
  const result = reconcileQuote(quote, opening, next)
  const nextText = printText(findCard(next, 'coordinates').card)
  assert.equal(result.status, 'follow')
  assert.equal(nextText.slice(result.start, result.end), quote.text)
  assert.ok(result.start > quote.start)
  assert.equal(result.start, nextText.indexOf(quote.text))
  assert.equal(result.backward, true)
})

test('the rewritten 三号标尺 excerpt ends clearly while the original excerpt and source stay', () => {
  const quote = coordinatesQuote(opening)
  const next = prepareRevision(opening, batchById['quote-copy'])
  const result = reconcileQuote(quote, opening, next)
  assert.equal(result.status, 'ended')
  assert.equal(result.reason, 'rewritten')
  assert.equal(result.text, '潮线以三号标尺为准')
  assert.equal(result.id, 'coordinates')
  assert.equal(result.title, '站位释义')
  assert.equal(result.revision, 'opening')
})

test('removing the source card ends the quote as removed while preserving its provenance', () => {
  const quote = coordinatesQuote(opening)
  const removed = structuredClone(opening)
  findCard(removed, 'coordinates').lane.cards =
    findCard(removed, 'coordinates').lane.cards.filter(card => card.id !== 'coordinates')
  const result = reconcileQuote(quote, opening, removed)
  assert.equal(result.status, 'ended')
  assert.equal(result.reason, 'removed')
  assert.equal(result.text, quote.text)
  assert.equal(result.revision, 'opening')
})

test('ambiguous duplicate excerpts without context do not auto-follow', () => {
  const edition = structuredClone(opening)
  findCard(edition, 'coordinates').card.runs =
    [{ text: '水位。水位。水位。', style: 'plain' }]
  const quote = {
    id: 'coordinates', title: '站位释义', revision: edition.revision,
    start: 0, end: 3, text: '水位。', before: '', after: '', backward: false
  }
  const next = structuredClone(edition)
  // 摘录仍在新稿中且重复出现，原位被占、无前后文可区分 → 含混结束
  findCard(next, 'coordinates').card.runs =
    [{ text: '前缀水位。水位。水位。', style: 'plain' }]
  const result = reconcileQuote(quote, edition, next)
  assert.equal(result.status, 'ended')
  assert.equal(result.reason, 'ambiguous')
  assert.equal(result.text, '水位。')
})

test('a unique relocated excerpt is followed even when its old offset is occupied', () => {
  const edition = structuredClone(opening)
  findCard(edition, 'coordinates').card.runs =
    [{ text: '前缀文字。唯一锚点。后缀。', style: 'plain' }]
  const quote = {
    id: 'coordinates', title: '站位释义', revision: edition.revision,
    start: 5, end: 10, text: '唯一锚点。',
    before: '前缀文字。', after: '后缀。', backward: false
  }
  const next = structuredClone(edition)
  findCard(next, 'coordinates').card.runs =
    [{ text: '更长的前缀文字。唯一锚点。后缀。', style: 'plain' }]
  const result = reconcileQuote(quote, edition, next)
  assert.equal(result.status, 'follow')
  assert.equal(result.start, printText(findCard(next, 'coordinates').card).indexOf('唯一锚点。'))
})

test('a unique excerpt still follows when surrounding text shrinks beyond the old offset', () => {
  const edition = structuredClone(opening)
  findCard(edition, 'coordinates').card.runs =
    [{ text: '较长的前缀文字。保留锚点。后缀。', style: 'plain' }]
  const quote = {
    id: 'coordinates', title: '站位释义', revision: edition.revision,
    start: 9, end: 14, text: '保留锚点。',
    before: '较长的前缀文字。', after: '后缀。', backward: false
  }
  const next = structuredClone(edition)
  findCard(next, 'coordinates').card.runs =
    [{ text: '短。保留锚点。后缀。', style: 'plain' }]
  const result = reconcileQuote(quote, edition, next)
  assert.equal(result.status, 'follow')
  assert.equal(result.start, 2)
  assert.equal(printText(findCard(next, 'coordinates').card).slice(result.start, result.end), '保留锚点。')
})

test('quotation document is deliverable when following and review-only when ended', () => {
  const follow = reconcileQuote(
    coordinatesQuote(opening, '，超过标尺覆盖范围的读数另列。'),
    opening, prepareRevision(opening, batchById['restamp']))
  const followDoc = quotation({ quote: follow }, opening)
  assert.equal(followDoc.deliverable, true)
  assert.equal(followDoc.state, '可交接')
  assert.equal(followDoc.sourceCard, 'coordinates')
  assert.equal(followDoc.backward, true)
  assert.equal(followDoc.filedRevision, 'opening')

  const rewritten = prepareRevision(opening, batchById['quote-copy'])
  const ended = reconcileQuote(coordinatesQuote(opening), opening, rewritten)
  const endedDoc = quotation({ quote: ended }, rewritten)
  assert.equal(endedDoc.deliverable, false)
  assert.equal(endedDoc.state, '须复核')
  assert.equal(endedDoc.reason, '原文已改写')
  assert.equal(endedDoc.originalExcerpt, '潮线以三号标尺为准')
  assert.match(endedDoc.currentText, /四号标尺/)
})

test('native selection bookmark follows moving text and drops when the excerpt was rewritten', () => {
  const rewritten = reconcileSelection(
    coordinatesQuote(opening), opening,
    prepareRevision(opening, batchById['quote-copy']))
  assert.equal(rewritten, null)

  const kept = reconcileSelection(
    coordinatesQuote(opening, '，超过标尺覆盖范围的读数另列。'),
    opening, prepareRevision(opening, batchById['quote-copy']))
  assert.equal(kept.id, 'coordinates')
  assert.equal(kept.backward, true)
  assert.ok(kept.start > 5)
})
