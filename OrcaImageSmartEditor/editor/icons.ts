const icons: Record<string, string> = {
  cutout: 'M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m13-5v4a1 1 0 0 1-1 1h-4M15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM6 18c0-6 12-6 12 0Z',
  levels: 'M2 20h20M4 17v-4m4 4V7m4 10V3m4 14V9m4 8v-6',
  curves: 'M3 3v18h18M4 17C17 17 7 6 21 5',
  send: 'M3 4l18 8-18 8 3-8-3-8ZM6 12h15',
  zoom: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M16 16l6 6M7 10h6M10 7v6',
  hand: 'M5 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v8l2-3q3-2 2 2l-4 8-3 2H9l-3-3-4-6q-1-3 3-1Z',
  move: 'M12 2v20M2 12h20M9 5l3-3 3 3M5 9l-3 3 3 3m4 4 3 3 3-3m4-10 3 3-3 3',
  select: 'M4 7V4h3m4 0h2m4 0h3v3m0 4v2m0 4v3h-3m-4 0h-2m-4 0H4v-3m0-4v-2',
  brush: 'M9 14Q19-1 22 2T13 17ZM9 14C4 13 7 19 2 20Q12 23 13 17Z',
  erase: 'M2 14L14 2l8 8-11 11H9ZM8 8l9 9M9 21h13',
  text: 'M4 8V4h16v4M12 4v16M8 20h8',
  layers: 'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  image: 'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M15 8h1',
  up: 'M5 15l7-7 7 7', down: 'M5 9l7 7 7-7',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  folder: 'M3 18V5h7l2 3h8v3M3 19l3-8h16l-3 8Z',
  link: 'M9 15l6-6M7 11l-2 2a4.3 4.3 0 0 0 6 6l2-2M17 13l2-2a4.3 4.3 0 0 0-6-6l-2 2',
  undo: 'M4 10h10a6 6 0 0 1 6 6v2M9 5l-5 5 5 5',
  redo: 'M20 10H10a6 6 0 0 0-6 6v2M15 5l5 5-5 5',
  reset: 'M4 10a8.5 8.5 0 1 1 1 7M4 4v6h6',
  compare: 'M12 2v20M9 5H4v14h5M15 5h5v14h-5',
  eye: 'M2 12Q12-4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  split: 'M8 8l-4 4 4 4M16 8l4 4-4 4',
  copy: 'M9 9h11v12H9zM15 6V3H4v12h2',
  save: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  plus: 'M5 12h14M12 5v14', minus: 'M5 12h14',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  sliders: 'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4h4v4H8zm6 6h4v4h-4zM6 16h4v4H6Z',
  crop: 'M6 2v16h16M2 6h16v16',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  palette: 'M12 3a9 9 0 1 0 0 18c2 0 3-1 2-3s0-4 3-4c6 0 5-11-5-11ZM8 9h.5M12 7h.5M16 9h.5M7 13h.5',
  rotate: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  flip: 'M12 2v20M9 5v14H2zm6 0v14h7Z',
  check: 'M4 12l5 5L20 6'
}
for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-icon]'))) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  for (const [key, value] of Object.entries({
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'
  })) svg.setAttribute(key, value)
  path.setAttribute('d', icons[el.dataset.icon!])
  svg.append(path)
  el.append(svg)
}
