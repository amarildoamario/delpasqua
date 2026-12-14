const CONTAINED_PRODUCT_IMAGES = [
  "EVO-750-ml-gpt.png",
  "EVO-500ml-transparent.png",
  "vino-vittoria.png",
] as const

const TRANSPARENT_PRODUCT_IMAGE_OVERRIDES = {
  "EVO-750-ml-gpt.png": "/products/EVO-500ml-transparent.png",
  "vino-vittoria.png": "/products_no_background/vino-vittoria-no-background.png",
} as const

// Uniform packshots include transparent margins; preserve their full silhouette.
export function isUniformProductImage(imageSrc?: string | null) {
  return /^\/products\/(?:fruttato-(?:leggero|medio|intenso)-(?:bottiglia|latta)-[a-z0-9]+|EVO-latta-(?:750ml|1lt|3lt|5lt)(?:-v2)?)\.webp(?:[?#]|$)/.test(imageSrc ?? "")
}

// Optical framing for cards only. Bounds compensate for whitespace baked into
// older photographs; the source files and product-detail gallery stay intact.
// bounds = [left, top, width, height], measured on the original canvas.
export function getProductCardImagePresentation(imageSrc: string): {
  canvas: [number, number]
  bounds: [number, number, number, number]
  height: number
} {
  // EVO has two real container shapes. Legacy URLs are rewritten to these photos.
  if (/\/EVO-latta-750ml(?:-v2)?\.webp(?:[?#]|$)/.test(imageSrc)) {
    return { canvas: [1200, 1800], bounds: [430, 111, 341, 1579], height: 86 }
  }
  if (/\/EVO-latta-(?:1|3|5)lt(?:-v2)?\.(?:webp|png)(?:[?#]|$)/.test(imageSrc)) {
    return { canvas: [1200, 1800], bounds: [231, 111, 738, 1579], height: 78 }
  }
  if (isUniformProductImage(imageSrc)) {
    if (imageSrc.includes("-latta-") || imageSrc.includes("EVO-latta-")) {
      return { canvas: [1200, 1800], bounds: [22, 120, 1156, 1560], height: 76 }
    }
    if (imageSrc.includes("-bottiglia-500ml")) {
      return { canvas: [1200, 1800], bounds: [422, 92, 356, 1616], height: 92 }
    }
    return { canvas: [1200, 1800], bounds: [397, 92, 406, 1616], height: 92 }
  }
  if (imageSrc.includes("EVO-750-ml-gpt.png") || imageSrc.includes("EVO-500ml-transparent.png")) {
    return { canvas: [1024, 1536], bounds: [212, 83, 597, 1328], height: 92 }
  }
  if (/\/(tartufo|peperoncino)\.jpg(?:[?#]|$)/.test(imageSrc)) {
    return { canvas: [1024, 1024], bounds: [451, 276, 123, 542], height: 90 }
  }
  if (imageSrc.includes("vino-vittoria.png")) {
    return { canvas: [1023, 1537], bounds: [322, 62, 371, 1447], height: 92 }
  }
  return { canvas: [1, 1], bounds: [0, 0, 1, 1], height: 86 }
}

export function shouldContainProductImage(imageSrc?: string | null) {
  if (!imageSrc) return false

  return CONTAINED_PRODUCT_IMAGES.some((imageName) => imageSrc.includes(imageName))
}

export function resolveTransparentProductImage(imageSrc?: string | null) {
  if (!imageSrc) return ""

  for (const [imageName, transparentSrc] of Object.entries(TRANSPARENT_PRODUCT_IMAGE_OVERRIDES)) {
    if (imageSrc.includes(imageName)) return transparentSrc
  }

  return imageSrc
}
