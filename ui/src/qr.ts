import jsQR from 'jsqr'

/** Liest den Text eines QR-Codes aus einem Bild (Datei, Screenshot, Zwischenablage). null = kein QR-Code gefunden. */
export async function decodeQr(img: Blob): Promise<string | null> {
  const bmp = await createImageBitmap(img)
  try {
    // Große Screenshots verkleinert und in Originalgröße versuchen: jsQR scheitert gelegentlich an sehr feinen Codes.
    for (const max of [1600, 800, 2400]) {
      const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
      const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k)
      const c = document.createElement('canvas'); c.width = w; c.height = h
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h)
      const r = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' })
      if (r?.data) return r.data
    }
    return null
  } finally { bmp.close() }
}

/** Ein Kamerabild (laufendes Video) auf einen QR-Code prüfen. null = keiner im Bild. */
export function scanVideo(v: HTMLVideoElement, c: HTMLCanvasElement): string | null {
  if (v.readyState < 2 || !v.videoWidth) return null
  const k = Math.min(1, 720 / v.videoWidth)
  const w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k)
  c.width = w; c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(v, 0, 0, w, h)
  return jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })?.data || null
}
