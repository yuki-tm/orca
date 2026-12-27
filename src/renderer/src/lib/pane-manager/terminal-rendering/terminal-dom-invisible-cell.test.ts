// @vitest-environment happy-dom
import { Terminal } from '@xterm/xterm'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const CELL_WIDTH = 10
/** A Kitty image placeholder, in a font that draws it three cells wide. */
const WIDE = '\u{10EEEE}'
const textWidth = (text: string): number =>
  [...text].reduce((width, char) => width + (char === WIDE ? 3 * CELL_WIDTH : CELL_WIDTH), 0)

beforeEach(() => {
  // happy-dom has no layout, so give xterm the font's widths.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: xterm only calls measureText on this stub.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText: (text: string) => ({ width: textWidth(text) })
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return textWidth(this.textContent ?? '')
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20)
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

/** Where the browser starts drawing `text` in the first row: glyph widths plus letter-spacing. */
function leftEdgeOf(text: string, row: Element): number {
  let left = 0
  for (const span of row.querySelectorAll('span')) {
    const content = span.textContent ?? ''
    const at = content.indexOf(text)
    const before = at === -1 ? content : content.slice(0, at)
    const spacing = Number.parseFloat(span.style.letterSpacing || '0')
    left += textWidth(before) + [...before].length * spacing
    if (at !== -1) {
      return left
    }
  }
  throw new Error(`"${text}" is not in the row`)
}

it('keeps text in its column after invisible cells whose own text is wider than a cell', async () => {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const terminal = new Terminal({ cols: 20, rows: 2 })
  terminal.open(container)
  terminal.write(`ab\x1b[8m${WIDE}${WIDE}\x1b[28mafter`)
  const row = container.querySelector('.xterm-rows > div')!
  await vi.waitFor(() => expect(row.textContent).toContain('after'))
  expect(leftEdgeOf('after', row)).toBe(4 * CELL_WIDTH)
  terminal.dispose()
})
