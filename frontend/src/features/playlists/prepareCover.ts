const SIZE = 1080
// The API refuses requests over 1 MiB, and the JSON around the data URL is tiny.
const MAX_CHARS = 1_000_000

/** A picked image as a square JPEG `data:` URL of at most 1080 px, cropped from
 *  the middle. The server decodes and re-encodes it anyway; scaling it here is
 *  what keeps a phone photo under the request limit. */
export async function prepareCover(file: Blob): Promise<string> {
  const src = URL.createObjectURL(file)
  try {
    const img = await load(src)
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    if (!side) throw new Error('empty image')
    const out = Math.min(SIZE, side)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = out
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out)
    for (const quality of [0.88, 0.75, 0.6]) {
      const data = canvas.toDataURL('image/jpeg', quality)
      if (data.length <= MAX_CHARS) return data
    }
    throw new Error('image too large')
  } finally {
    URL.revokeObjectURL(src)
  }
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('not an image'))
    img.src = src
  })
}
