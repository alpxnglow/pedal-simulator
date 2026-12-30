// Shared canvas helpers for the instruments.
export const INK = { grid: '#262b30', text: '#98a1aa', in: '#3f8fdc', out: '#d97a1f', cross: '#6d767f' };

/** Match the canvas to its CSS size and pixel density. Returns { g, w, h } in CSS pixels. */
export function prepare(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight, r = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) { canvas.width = Math.round(w * r); canvas.height = Math.round(h * r); }
  const g = canvas.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); g.font = '11px system-ui, "Segoe UI", sans-serif'; g.lineWidth = 1; g.lineJoin = 'round';
  return { g, w, h };
}
/** Track the pointer over a canvas; null when outside. */
export function pointer(canvas) { const p = { x: null }; canvas.addEventListener('pointermove', (e) => { p.x = e.offsetX; }); canvas.addEventListener('pointerleave', () => { p.x = null; }); return p; }
