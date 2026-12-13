export function paint(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.getContext('2d')!
}

export function generator() {
  let seed = 8023
  return () => (seed = Math.imul(seed, 16807) >>> 0) / 4294967296
}
