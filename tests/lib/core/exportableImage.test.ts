/**
 * E9: an image reaches a paged export in a format its engine can embed, or
 * not at all — never a WEBP that vanishes silently from Word, nor a GIF handed
 * to pdfmake, which reads only PNG and JPEG.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { exportableImage, PDF_IMAGE_TYPES, DOCX_IMAGE_TYPES, imageInfoFromDataUrl } from '../../../src/lib/core/image'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const GIF = `data:image/gif;base64,${Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, ...new Array(24).fill(0)]).toString('base64')}`
const WEBP = `data:image/webp;base64,${Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '.padEnd(40, '\u0000')).toString('base64')}`

/** A browser whose canvas re-encodes every image as PNG. */
function stubBrowser(decodes = true) {
  class FakeImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    naturalWidth = 4
    naturalHeight = 3
    set src(_v: string) { queueMicrotask(() => (decodes ? this.onload?.() : this.onerror?.())) }
  }
  vi.stubGlobal('Image', FakeImage)
  vi.stubGlobal('document', {
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {} }), toDataURL: () => PNG }),
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('exportableImage', () => {
  it('passes a format the engine embeds through untouched', async () => {
    expect(await exportableImage(PNG, PDF_IMAGE_TYPES)).toBe(PNG)
    expect(await exportableImage(GIF, DOCX_IMAGE_TYPES)).toBe(GIF)
  })

  it('re-encodes what the engine cannot embed as PNG', async () => {
    stubBrowser()
    expect(await exportableImage(GIF, PDF_IMAGE_TYPES)).toBe(PNG)
    const webp = await exportableImage(WEBP, DOCX_IMAGE_TYPES)
    expect(imageInfoFromDataUrl(webp)?.type).toBe('png')
  })

  it('leaves the image out when it cannot be re-encoded, rather than failing', async () => {
    expect(await exportableImage(WEBP, PDF_IMAGE_TYPES)).toBeNull()
    stubBrowser(false)
    expect(await exportableImage(WEBP, PDF_IMAGE_TYPES)).toBeNull()
  })

  it('never re-encodes a non-raster value', async () => {
    stubBrowser()
    expect(await exportableImage('data:image/svg+xml;base64,PHN2Zy8+', PDF_IMAGE_TYPES)).toBeNull()
    expect(await exportableImage('https://example.com/a.png', PDF_IMAGE_TYPES)).toBeNull()
    expect(await exportableImage(null, PDF_IMAGE_TYPES)).toBeNull()
  })
})
