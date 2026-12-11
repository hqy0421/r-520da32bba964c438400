import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, eventually } from './chromium.mjs'

test('built workbench exercises native input, mutation observation, layout, and normal delivery', {
  timeout: 45000
}, async t => {
  const browser = await chromium({ output: true })
  t.after(() => browser.close())
  const page = await browser.open()
  const run = expression => page.evaluate(expression)
  t.diagnostic(browser.version.product)

  assert.deepEqual(await run(`[
    document.querySelectorAll('[data-lane]').length,
    document.querySelectorAll('[data-card]').length,
    new URL(location.href).hostname,
    typeof MutationObserver,
    document.querySelector('[data-frame]').clientHeight > 300
  ]`), [3, 12, '127.0.0.1', 'function', true])

  await run(`document.querySelector('[data-card="credits"] [data-note]').focus()`)
  await page.call('Input.insertText', { text: '核对材料出处' })
  await run(`document.querySelector('[data-revision="quote-copy"] [data-action="apply"]').click()`)
  await eventually(() => run(`document.querySelector('[data-current]').dataset.revisionId === 'quote-copy'
    && document.querySelector('[data-current]').dataset.busy === 'false'`))
  assert.equal(await run(`document.querySelector('[data-card="credits"] [data-note]').value`),
    '核对材料出处')
  assert.match(await run(`document.querySelector('[data-card="coordinates"] [data-copy]').textContent`),
    /四号标尺/)
  assert.equal(await run(`document.querySelector('[data-metric="records"] dd').textContent`), '1')

  await run(`document.querySelector('[data-action="verify-press"]').click()`)
  assert.match(await run(`document.querySelector('[data-result="approval"]').textContent`), /可交印/)
  await run(`document.querySelector('[data-action="reset"]').click()
    document.querySelector('[data-field="mode"]').value = 'rebuild'
    document.querySelector('[data-revision="quote-copy"] [data-action="apply"]').click()`)
  await eventually(() => run(`document.querySelector('[data-current]').dataset.revisionId === 'quote-copy'
    && document.querySelector('[data-current]').dataset.busy === 'false'`))
  assert.equal(await run(`document.querySelector('[data-metric="added"] dd').textContent`), '4')
  assert.match(await run(`document.querySelector('[data-pane="report"]').textContent`), /整页重建/)
  assert.equal(await run(`document.querySelector('[data-card="credits"] [data-note]').value`), '')
})

const selectCopy = (card, needle, backward) => `(() => {
  const copy = document.querySelector('[data-card="${card}"] [data-copy]')
  const at = copy.textContent.indexOf(${JSON.stringify(needle)})
  if (at < 0) throw new Error('needle missing')
  const point = offset => {
    const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
    let remaining = offset
    let node = walker.nextNode()
    while (node) {
      if (remaining <= node.data.length) return { node, offset: remaining }
      remaining -= node.data.length
      node = walker.nextNode()
    }
    throw new Error('offset out of range')
  }
  const start = point(at)
  const end = point(at + ${JSON.stringify(needle)}.length)
  const selection = document.getSelection()
  selection.removeAllRanges()
  selection.setBaseAndExtent(
    ${backward ? 'end.node, end.offset, start.node, start.offset' : 'start.node, start.offset, end.node, end.offset'}
  )
  return at
})()`

const readSelection = card => `(() => {
  const selection = document.getSelection()
  if (!selection.rangeCount || selection.isCollapsed) return { collapsed: true }
  const range = selection.getRangeAt(0)
  const copy = document.querySelector('[data-card="${card}"] [data-copy]')
  const measure = document.createRange()
  measure.selectNodeContents(copy)
  measure.setEnd(range.startContainer, range.startOffset)
  const start = measure.toString().length
  measure.setEnd(range.endContainer, range.endOffset)
  const end = measure.toString().length
  return {
    collapsed: false,
    text: range.toString(),
    start,
    end,
    backward: selection.anchorNode === range.endContainer &&
      selection.anchorOffset === range.endOffset
  }
})()`

test('native selection moves with revised text and keeps direction; rewritten quotes end clearly', {
  timeout: 45000
}, async t => {
  const browser = await chromium({ output: true })
  t.after(() => browser.close())
  const page = await browser.open()
  const run = expression => page.evaluate(expression)

  const needle = '，超过标尺覆盖范围的读数另列。'
  const originalStart = await run(selectCopy('coordinates', needle, true))
  assert.deepEqual(await run(readSelection('coordinates')), {
    collapsed: false, text: needle, start: originalStart,
    end: originalStart + needle.length, backward: true
  })

  await run(`document.querySelector('[data-revision="quote-copy"] [data-action="apply"]').click()`)
  await eventually(() => run(`document.querySelector('[data-current]').dataset.revisionId === 'quote-copy'
    && document.querySelector('[data-current]').dataset.busy === 'false'`))

  const moved = await run(readSelection('coordinates'))
  assert.equal(moved.collapsed, false)
  assert.equal(moved.text, needle)
  assert.equal(moved.backward, true)
  assert.ok(moved.start > originalStart)
  assert.match(await run(`document.querySelector('[data-card="coordinates"] [data-copy]').textContent`),
    /四号标尺/)

  await run(`document.querySelector('[data-action="take-quote"]').click()`)
  assert.match(await run(`document.querySelector('[data-quote-state]').textContent`), /可交接/)
  assert.equal(await run(`document.querySelector('[data-quote]').textContent`), needle)
  assert.equal(await run(`Boolean(document.querySelector('[data-action="export-quote"]'))`), true)

  await run(`document.querySelector('[data-action="reset"]').click()`)
  await eventually(() => run(`document.querySelector('[data-current]').dataset.revisionId === 'opening'`))
  await run(selectCopy('coordinates', '潮线以三号标尺为准', false))
  await run(`document.querySelector('[data-action="take-quote"]').click()`)
  assert.match(await run(`document.querySelector('[data-quote-state]').textContent`), /可交接/)

  await run(`document.querySelector('[data-revision="quote-copy"] [data-action="apply"]').click()`)
  await eventually(() => run(`document.querySelector('[data-current]').dataset.revisionId === 'quote-copy'
    && document.querySelector('[data-current]').dataset.busy === 'false'`))

  const state = await run(`document.querySelector('[data-quote-state]').textContent`)
  assert.match(state, /须复核/)
  assert.match(state, /原文已改写/)
  assert.match(await run(`document.querySelector('[data-quote]').textContent`), /三号标尺/)
  assert.equal(await run(`Boolean(document.querySelector('[data-action="export-quote"]'))`), false)
  assert.equal(await run(`Boolean(document.querySelector('[data-action="clear-quote"]'))`), true)
  assert.equal(await run(`document.getSelection().isCollapsed`), true)
})
