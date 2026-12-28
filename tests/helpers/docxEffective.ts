/**
 * What a Word export LOOKS like, as opposed to how it is written.
 *
 * The exporter puts formatting in named styles and states on a paragraph or
 * run only what differs from its style. A test that asks "is this run bold,
 * 11 pt and grey?" must therefore read the style chain too. This rewrites
 * `word/document.xml` with every paragraph and run carrying the formatting it
 * ends up with (document defaults, then the style chain, then its own), in one
 * fixed order, so an assertion can look for `<w:b/>` or `<w:sz w:val="22"/>`
 * where it always did.
 */
import { strFromU8, unzipSync } from 'fflate'

type Props = Map<string, string>

const CHILD = /<(w:[A-Za-z]+)((?:\s[^>]*?)?)\/>|<(w:[A-Za-z]+)((?:\s[^>]*)?)>([\s\S]*?)<\/\3>/g

function children(inner: string): Props {
  const out: Props = new Map()
  for (const m of inner.matchAll(CHILD)) out.set(m[1] ?? m[3], m[0])
  return out
}

const attrs = (el: string): Map<string, string> =>
  new Map([...el.matchAll(/(w:[A-Za-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]))

/** Word merges these two attribute by attribute; everything else replaces whole. */
const BY_ATTRIBUTE = new Set(['w:spacing', 'w:ind'])

function merge(base: Props, over: Props): Props {
  const out = new Map(base)
  for (const [name, el] of over) {
    const under = out.get(name)
    if (under && BY_ATTRIBUTE.has(name)) {
      const a = new Map([...attrs(under), ...attrs(el)])
      out.set(name, `<${name} ${[...a].map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
    } else out.set(name, el)
  }
  return out
}

interface Style { basedOn: string | null; pPr: Props; rPr: Props }

const inner = (xml: string, tag: string): string =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? ''

function readStyles(xml: string): { styles: Map<string, Style>; pDefault: Props; rDefault: Props } {
  const styles = new Map<string, Style>()
  for (const m of xml.matchAll(/<w:style [^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const body = m[2]
    const pPr = inner(body, 'w:pPr')
    // A paragraph style's run properties sit beside its pPr, not inside it.
    const rPr = inner(body.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/, ''), 'w:rPr')
    styles.set(m[1], {
      basedOn: /<w:basedOn w:val="([^"]+)"/.exec(body)?.[1] ?? null,
      pPr: children(pPr), rPr: children(rPr),
    })
  }
  const defaults = inner(xml, 'w:docDefaults')
  return {
    styles,
    pDefault: children(inner(inner(defaults, 'w:pPrDefault'), 'w:pPr')),
    rDefault: children(inner(inner(defaults, 'w:rPrDefault'), 'w:rPr')),
  }
}

function chain(styles: Map<string, Style>, id: string | null, pick: 'pPr' | 'rPr'): Props {
  const path: Style[] = []
  for (let at = id, guard = 0; at && guard < 20; guard++) {
    const s = styles.get(at)
    if (!s) break
    path.unshift(s)
    at = s.basedOn
  }
  return path.reduce((acc, s) => merge(acc, s[pick]), new Map() as Props)
}

const OFF = /w:val="(?:false|0|none)"/
const TOGGLES = ['w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:caps', 'w:keepNext', 'w:keepLines']
const R_ORDER = ['w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:color', 'w:sz', 'w:szCs', 'w:u', 'w:shd']
const P_ORDER = ['w:keepNext', 'w:keepLines', 'w:pageBreakBefore', 'w:pBdr', 'w:tabs', 'w:spacing', 'w:ind', 'w:jc']

function settle(props: Props): Props {
  const out = new Map(props)
  for (const t of TOGGLES) if (OFF.test(out.get(t) ?? '')) out.delete(t)
  if (/w:val="auto"/.test(out.get('w:color') ?? '')) out.delete('w:color')
  if (OFF.test(out.get('w:u') ?? '')) out.delete('w:u')
  if (/w:val="(?:left|start)"/.test(out.get('w:jc') ?? '')) out.delete('w:jc')
  for (const name of BY_ATTRIBUTE) {
    const el = out.get(name)
    if (!el) continue
    const a = [...attrs(el)].filter(([k, v]) => !(v === '0' && ['w:before', 'w:after', 'w:left', 'w:hanging'].includes(k)))
    if (a.length) out.set(name, `<${name} ${a.sort(([x], [y]) => x.localeCompare(y)).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
    else out.delete(name)
  }
  out.delete('w:pStyle')
  out.delete('w:rStyle')
  out.delete('w:outlineLvl')
  out.delete('w:rPr')
  return out
}

function write(tag: string, props: Props, order: string[]): string {
  const names = [...order.filter((n) => props.has(n)), ...[...props.keys()].filter((n) => !order.includes(n)).sort()]
  return names.length ? `<${tag}>${names.map((n) => props.get(n)).join('')}</${tag}>` : ''
}

const upper = (text: string): string =>
  text.split(/(&[a-zA-Z#0-9]+;)/).map((piece, i) => (i % 2 ? piece : piece.toUpperCase())).join('')

/** `word/document.xml` with each paragraph's and run's inherited formatting written onto it. */
export function effectiveDocumentXml(documentXml: string, stylesXml: string): string {
  const { styles, pDefault, rDefault } = readStyles(stylesXml)
  return documentXml.replace(/<w:p(?: [^>]*)?>([\s\S]*?)<\/w:p>/g, (_all, body: string) => {
    const own = /^<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(body)
    const direct = children(own?.[1] ?? '')
    const styleId = /w:val="([^"]+)"/.exec(direct.get('w:pStyle') ?? '')?.[1] ?? null
    const pPr = settle(merge(merge(pDefault, chain(styles, styleId, 'pPr')), direct))
    const runBase = merge(rDefault, chain(styles, styleId, 'rPr'))
    const rest = (own ? body.slice(own[0].length) : body).replace(/<w:r>([\s\S]*?)<\/w:r>/g, (_r, run: string) => {
      const mine = /^<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(run)
      const set = children(mine?.[1] ?? '')
      const charId = /w:val="([^"]+)"/.exec(set.get('w:rStyle') ?? '')?.[1] ?? null
      const merged = merge(merge(runBase, chain(styles, charId, 'rPr')), set)
      const caps = merged.has('w:caps') && !OFF.test(merged.get('w:caps')!)
      const rPr = settle(merged)
      rPr.delete('w:caps')
      const content = mine ? run.slice(mine[0].length) : run
      const text = caps ? content.replace(/(<w:t(?: [^>]*)?>)([^<]*)(<\/w:t>)/g, (_t, a: string, t: string, z: string) => a + upper(t) + z) : content
      return `<w:r>${write('w:rPr', rPr, R_ORDER)}${text}</w:r>`
    })
    return `<w:p>${write('w:pPr', pPr, P_ORDER)}${rest}</w:p>`
  })
}

/** The effective document of a `.docx` blob: what the tests of an export's LOOK read. */
export async function effectiveDocx(blob: Blob): Promise<string> {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
  const doc = files['word/document.xml']
  const styles = files['word/styles.xml']
  if (!doc || !styles) throw new Error('not a Word package: document.xml or styles.xml is missing')
  return effectiveDocumentXml(strFromU8(doc), strFromU8(styles))
}
