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

export function drawSky() {
  const ctx = paint(480, 300)
  const rand = generator()
  const grad = ctx.createLinearGradient(0, 0, 0, 300)
  grad.addColorStop(0, '#6dc5f0')
  grad.addColorStop(0.6, '#bceaff')
  grad.addColorStop(1, '#f6f4e9')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 480, 300)
  function cloud(x: number, y: number) {
    for (let i = 0; i < 2; i++) {
      const t = y - i * 3
      ctx.fillStyle = i ? '#ffffffdc' : '#ceeefe'
      ctx.fillRect(x, t, 74, 5)
      ctx.fillRect(x + 7, t - 4, 56, 6)
      ctx.fillRect(x + 15, t - 8, 40, 9)
      ctx.fillRect(x + 24, t - 13, 20, 6)
      ctx.fillRect(x + 32, t - 17, 21, 14)
      ctx.fillRect(x + 37, t - 20, 11, 4)
      ctx.fillRect(x - 10, t + 3, 12, 2)
      ctx.fillRect(x + 54, t - 9, 8, 8)
      ctx.fillRect(x + 79, t + 2, 9, 2)
    }
  }
  for (const [x, y] of [
    [-32, 28],
    [57, 55],
    [145, 36],
    [283, 72],
    [389, 46],
    [455, 24],
    [-24, 123],
    [413, 153],
    [-48, 197],
    [37, 234],
    [332, 236],
    [438, 211],
    [17, 277],
    [371, 283],
    [155, 282],
  ])
    cloud(x, y)
  for (let row = 0; row < 2; row++) {
    ctx.globalAlpha = 0.3
    for (let x = -4; x < 480; x += 16) {
      const y = Math.floor(253 + rand() * 32) + row * 16
      ctx.fillStyle = row ? '#84bddb' : '#a6d9e9'
      ctx.fillRect(x, y, 15, 300 - y)
      ctx.fillRect(x + 2, y - 3, 8, 3)
      ctx.fillStyle = '#ffffff'
      for (let i = 2; i < 14; i += 4)
        for (let j = y + 3; j < 300; j += 5) ctx.fillRect(x + i, j, 2, 3)
    }
  }
  return ctx.canvas
}
