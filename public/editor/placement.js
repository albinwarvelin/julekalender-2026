// Search outward from the visible center (or a source block), in grid steps.
// No existing block or camera is moved when the viewport is crowded.
export function findPlacement(size, center, bounds, blocks, grid = 22) {
  const origin = { x: Math.round((center.x - size.width / 2) / grid) * grid, y: Math.round((center.y - size.height / 2) / grid) * grid };
  if (bounds && (size.width > bounds.width || size.height > bounds.height)) return origin;
  const free = point => blocks.every(block => point.x + size.width + 22 <= block.x || point.x >= block.x + block.width + 22 || point.y + size.height + 22 <= block.y || point.y >= block.y + block.height + 22);
  const visible = point => !bounds || (point.x >= bounds.x && point.y >= bounds.y && point.x + size.width <= bounds.x + bounds.width && point.y + size.height <= bounds.y + bounds.height);
  const limit = bounds ? Math.ceil(Math.max(bounds.width, bounds.height) / grid) + 2 : 100;
  for (let radius = 0; radius <= limit; radius++) {
    const ring = [];
    for (let dx = -radius; dx <= radius; dx++) for (const dy of radius ? [-radius, radius] : [0]) ring.push({ x: origin.x + dx * grid, y: origin.y + dy * grid });
    for (let dy = -radius + 1; dy < radius; dy++) for (const dx of [-radius, radius]) ring.push({ x: origin.x + dx * grid, y: origin.y + dy * grid });
    ring.sort((a, b) => Math.hypot(a.x - origin.x, a.y - origin.y) - Math.hypot(b.x - origin.x, b.y - origin.y));
    const point = ring.find(point => visible(point) && free(point));
    if (point) return point;
  }
  // A viewport smaller than a block, or completely full: keep it in view.
  return origin;
}
