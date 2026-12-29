import { describe, it, expect } from 'vitest'
import { psLiteral } from '../../../server/platform/psQuote'
import { elevatedHostsCommand } from '../../../server/platform/localHost'
import { buildNotifyCommand } from '../../../server/desktop/notify'

/** PowerShell ends a single-quoted literal on any of these, not only the ASCII one. */
const QUOTES = ["'", ...[0x2018, 0x2019, 0x201a, 0x201b].map((n) => String.fromCharCode(n))]

/** The text between the outer quotes, read the way PowerShell reads it; null when the literal ends early. */
function readBack(literal: string): string | null {
  if (literal[0] !== "'" || literal[literal.length - 1] !== "'") return null
  const body = literal.slice(1, -1)
  let out = ''
  for (let i = 0; i < body.length; i++) {
    if (QUOTES.includes(body[i])) {
      if (!QUOTES.includes(body[i + 1] ?? '')) return null
      i++
    }
    out += body[i]
  }
  return out
}

describe('psLiteral', () => {
  it('wraps plain text in single quotes', () => {
    expect(psLiteral('C:\\Program Files\\App')).toBe("'C:\\Program Files\\App'")
    expect(psLiteral('')).toBe("''")
  })

  it.each(QUOTES)('doubles %j, which PowerShell reads as a quote', (quote) => {
    const name = `O${quote}Brien`
    expect(psLiteral(name)).toBe(`'O${quote}${quote}Brien'`)
    expect(readBack(psLiteral(name))).toBe(name)
  })

  it('keeps a hostile value inside the literal', () => {
    for (const quote of QUOTES) {
      const hostile = `x${quote}; Remove-Item C:\\ -Recurse; ${quote}`
      expect(readBack(psLiteral(hostile))).toBe(hostile)
    }
  })

  it('leaves the other characters alone', () => {
    const text = 'a "b" `c` $d ; | & \\ ' + String.fromCharCode(0x201c) + String.fromCharCode(0x2032)
    expect(psLiteral(text)).toBe(`'${text}'`)
  })
})

describe('the commands built with it', () => {
  const curly = String.fromCharCode(0x2019)

  it('the elevated hosts write keeps a path with a typographic apostrophe inside its literal', () => {
    const tmp = `C:\\Users\\O${curly}Brien\\AppData\\Local\\Temp\\hosts.new`
    const { args } = elevatedHostsCommand('win32', tmp, 'C:\\Windows\\System32\\drivers\\etc\\hosts', 'a'.repeat(64))
    const encoded = /'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(args.join(' '))?.[1] ?? ''
    const code = Buffer.from(encoded, 'base64').toString('utf16le')
    expect(code).toContain(`ReadAllBytes('C:\\Users\\O${curly}${curly}Brien\\AppData\\Local\\Temp\\hosts.new')`)
  })

  it('a popup keeps a message with a typographic apostrophe inside its literal', () => {
    const cmd = buildNotifyCommand('Resume Studio', `It${curly}s here`, 'win32')
    expect(cmd.args.join(' ')).toContain(`'It${curly}${curly}s here'`)
  })
})
