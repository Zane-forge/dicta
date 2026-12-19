// Particle field for the generating pill. Kept as its own canvas renderer, from
// LiquidGlass-Vue's thinking-orbs (MIT), so the notebook can use it without Vue.
export type ThinkingOrbState = 'idle' | 'listening' | 'thinking' | 'planning' | 'searching'
  | 'connecting' | 'working' | 'solving' | 'writing'

const tau = Math.PI * 2
const { sin, cos, sqrt } = Math
const textWidths = [.72, .94, .82, .96, .52]

// All visible orbs draw together. Check the frame budget once per display refresh.
const activeOrbs = new Set<FrameRequestCallback>()
let frame = 0
const interval = 1000 / 60
let nextFrame = 0
function advance(now: number) {
  frame = requestAnimationFrame(advance)
  // Keep fractional time across refreshes on 90/120/144 Hz displays.
  // Allow for rounded timestamps at 60 Hz and skip missed frames after a stall.
  if (now + .5 < nextFrame) return
  nextFrame = (now - nextFrame >= interval ? now : nextFrame) + interval
  activeOrbs.forEach(draw => draw(now))
}

export function scheduleOrb(draw: FrameRequestCallback, running: boolean) {
  if (running) {
    activeOrbs.add(draw)
    if (!frame) frame = requestAnimationFrame(advance)
  } else {
    activeOrbs.delete(draw)
    if (!activeOrbs.size && frame) {
      cancelAnimationFrame(frame)
      frame = 0
      nextFrame = 0
    }
  }
}

// Normalized coordinates keep the same projection at inline and avatar sizes.
export function createOrbRenderer(ctx: CanvasRenderingContext2D, size: number) {
  const rows = size < 28 ? 6 : size < 48 ? 9 : 13
  const columns = rows * 2
  const count = rows * columns
  const latitudes = Array.from({ length: rows }, (_, row) => {
    const v = (row + .5) / rows
    const y = 2 * v - 1
    return { v, y, radius: sqrt(1 - y * y) }
  })
  const points = new Float32Array(count * 3)
  const from = new Float32Array(points.length)
  const lineDots = Math.floor(columns * .8)
  const nodes = rows + 3
  const bars = new Float64Array(9)
  let lastCursor = -1
  let nextChange = 0
  let lastInk: typeof ctx.fillStyle | undefined
  let previous: ThinkingOrbState | undefined
  let drawn = 0
  let blend = 1
  return (state: ThinkingOrbState, time: number, delta: number, still: boolean) => {
    const cursor = (time * 1.55 + 2.4) % 6
    // Between two dot changes the paragraph is identical. Never skip a morph,
    // a color change, or the first frame of the next paragraph.
    if (state === 'writing' && previous === state && blend === 1 &&
        cursor >= lastCursor && cursor < nextChange && ctx.fillStyle === lastInk) return
    if (state === 'writing') {
      lastCursor = cursor
      nextChange = 6
      lastInk = ctx.fillStyle
    }
    if (previous && previous !== state) {
      from.set(points.subarray(0, drawn * 3))
      from.fill(0, drawn * 3)
      blend = 0
    }
    previous = state
    blend = still ? 1 : Math.min(1, blend + delta / .45)
    const mix = blend * blend * (3 - 2 * blend)
    const half = ctx.canvas.width / 2
    ctx.setTransform(half, 0, 0, half, half, half)
    ctx.clearRect(-1, -1, 2, 2)
    ctx.lineWidth = .018
    const tilt = .35 + .28 * sin(time * .85)
    const ct = cos(tilt), st = sin(tilt)
    const scan = time * 2.3 - Math.PI / 2
    const breath = state === 'idle' ? .5 + .5 * sin(time * 1.8) : 0
    const spacing = state === 'planning' ? .46 + .1 * sin(time * 2) : 0
    if (state === 'listening') {
      for (let bar = 0; bar < bars.length; bar++) {
        const x = (bar - 4) / 4
        bars[bar] = .14 + (.9 - .75 * x * x) * (.58 + .42 * sin(time * 5 + bar * 2.3))
      }
    }
    let twist = 0
    // Only visit the full set during a morph, so outgoing particles can fade.
    const active = state === 'idle' ? columns * 2 + 1
      : state === 'listening' ? 9 * rows
      : state === 'planning' ? columns * 3
      : state === 'solving' ? nodes
      : state === 'writing' ? lineDots * textWidths.length
      : state === 'working' ? rows * 3 : count
    drawn = mix < 1 ? count : active
    for (let i = 0; i < drawn; i++) {
      const u = (i % columns) / columns
      const latitude = latitudes[Math.floor(i / columns)]
      const v = latitude.v
      const phase = tau * u
      let a = phase + time * .68
      let { y, radius } = latitude
      let light = 1
      let flat = false
      let weight = 1
      switch (state) {
        case 'idle': {
          flat = true
          a = 0
          const angle = i * Math.PI / columns
          const ring = i === 0 ? 0 : .62 + .25 * breath
          radius = ring * cos(angle)
          y = ring * sin(angle)
          light = i === 0 ? 1 : .8 - .4 * breath
          weight = i === 0 ? 2 + breath : 1
          break
        }
        case 'listening': {
          // Upright columns share an envelope but pulse at different phases.
          flat = true
          const bar = i % 9
          const x = (bar - 4) / 4
          a = 0
          radius = x
          y = (Math.floor(i / 9) % rows * 2 / (rows - 1) - 1) * bars[bar]
          weight = 1.35
          break
        }
        case 'thinking':
          if (u === 0) twist = v * 2 + .4 * sin(time + v * tau)
          a += twist
          y += .24 * radius * sin(a * 2 + time * 1.6 + v * 3)
          light = .72 + .28 * cos(a + v * 4)
          break
        case 'planning': {
          flat = true
          a = 0
          const level = Math.floor(i / columns) % 3
          const x = 1 - 4 * Math.abs(u - .5)
          radius = x
          y = (level - 1) * spacing + (u < .5 ? -.36 : .36) * (1 - Math.abs(x))
          light = .7 + .3 * cos(time * 3 - level * 2)
          weight = 1.36
          break
        }
        case 'searching': {
          // Radar sweep with a fading wake and fixed echoes.
          flat = true
          a = 0
          const angle = phase + (Math.floor(i / columns) % 2) * Math.PI / columns
          const distance = v + .5 / rows
          const lag = ((scan - angle) % tau + tau) % tau
          radius = distance * cos(angle)
          y = distance * sin(angle)
          light = (distance > .99 ? .58 : .10) + .77 * Math.exp(-lag * 1.55)
          if (i < rows) {
            radius = cos(scan) * i / rows
            y = sin(scan) * i / rows
            light = 1
          } else if (i % columns === 0 && Math.floor(i / columns) % 2 === 1) {
            const bearing = i / columns * 2.4
            radius = distance * cos(bearing)
            y = distance * sin(bearing)
            const age = ((scan - bearing) % tau + tau) % tau
            light = .28 + .72 * Math.exp(-age)
            weight = 1.8
          }
          break
        }
        case 'connecting':
          a = tau * i / count * 2 + time * 1.4 + (i % 2) * Math.PI
          y = 2 * i / count - 1
          radius = .82 * sqrt(1 - y * y)
          light = i % 3 === 0 ? 1 : .24
          break
        case 'working': {
          flat = true
          const progress = Math.floor(i / 3) % rows / (rows - 1)
          const angle = (i % 3) * tau / 3 + time * 2.6 - progress * 2.75
          const r = .15 + .82 * progress
          a = 0
          radius = r * cos(angle)
          y = r * sin(angle)
          light = 1 - progress * .48
          weight = 1.55
          break
        }
        case 'solving':
          a = i * 2.4 + time * .84
          y = (i % nodes + .5) * 2 / nodes - 1
          radius = sqrt(1 - y * y)
          weight = 1.85
          break
        case 'writing': {
          // Reveal lines in reading order, then hold the finished paragraph.
          flat = true
          a = 0
          const line = Math.floor(i / lineDots)
          const column = (i % lineDots) / (lineDots - 1)
          const width = textWidths[line] ?? 0
          y = (Math.min(4, line) - 2) * .35
          radius = (column * 2 - 1) * .93 + y * y * .42
          const age = cursor - line - column
          if (column <= width && age < .12) {
            nextChange = Math.min(nextChange, line + column + (age < 0 ? 0 : .12))
          }
          light = column > width ? 0 : age < 0 ? .16 : age < .12 ? 1 : .72
          weight = age >= 0 && age < .12 ? 1.9 : 1.25
          break
        }
      }
      if (i >= active) light = 0
      const x = flat ? radius : radius * cos(a), z = flat ? 0 : radius * sin(a)
      const k = i * 3
      const depth = flat ? 1 : (z * ct + y * st + 1) / 2
      const px = points[k] = from[k] * (1 - mix) + x * .86 * mix
      const py = points[k+1] = from[k+1] * (1 - mix) + (flat ? y : y * ct - z * st) * .86 * mix
      const alpha = points[k+2] = from[k+2] * (1 - mix) + (.26 + .74 * depth) * light * mix
      if (alpha < .01) continue
      if (state === 'solving' && i < nodes) {
        ctx.globalAlpha = alpha * .5 * mix
        ctx.beginPath()
        for (let j = 0; j < k; j += 3) {
          const dx = px - points[j], dy = py - points[j+1]
          if (dx * dx + dy * dy > .84 * .84) continue
          ctx.moveTo(points[j], points[j+1])
          ctx.lineTo(px, py)
        }
        ctx.stroke()
      }
      ctx.globalAlpha = Math.min(1, alpha)
      ctx.beginPath()
      ctx.arc(px, py, (.245 + .21 * alpha) * weight / rows, 0, tau)
      ctx.fill()
    }
  }
}
