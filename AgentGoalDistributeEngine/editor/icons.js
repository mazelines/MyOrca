const GoalIcons = (() => {
  const icons = {
    image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M3 17l5-5 4 4 4-6 5 6 M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z',
    folder: 'M3 5h7l2 3h9v12H3z M3 10h18',
    bot: 'M12 3v3 M10 3h4 M6 6h12q3 0 3 3v8q0 3-3 3H6q-3 0-3-3V9q0-3 3-3z M1 12v3 M23 12v3 M8 11v2 M16 11v2 M10 16h4',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0z M15 15l6 6',
    logo: 'M4 4h5v5H4z M15 15h5v5h-5z M15 4h5v5h-5z M9 6.5h6 M11.8 6.5v8a3 3 0 0 0 3 3H15',
    grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    undo: 'M9 4L3 10l6 6 M4 10h11a6 6 0 0 1 0 12h-3',
    redo: 'M15 4l6 6-6 6 M20 10H9a6 6 0 0 0 0 12h3',
    layers: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
    send: 'M3 3l19 9-19 9 3-9z M6 12h15',
    save: 'M12 3v12m-5-5 5 5 5-5 M4 15v5h16v-5',
    settings: 'M3 7h4m4 0h10 M3 17h10m4 0h4 M7 4h4v6H7z M13 14h4v6h-4z',
    target: 'M21 12a9 9 0 1 1-9-9 M17 12a5 5 0 1 1-5-5 M12 12l9-9 M16 8V4l3-3v4h4l-3 3z',
    bolt: 'M14 2 4 14h7l-1 8 10-12h-7z',
    code: 'M7 7l-5 5 5 5 M17 7l5 5-5 5 M14 4l-4 16',
    flask: 'M8 3h8 M10 3v6L4 19a1.5 1.5 0 0 0 1.5 2h13a1.5 1.5 0 0 0 1.5-2L14 9V3 M8 14h8',
    review: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z M15.5 15.5 22 22 M7 10l2 2 4-4',
    rise: 'M3 18l6-6 4 4 8-10 M14 6h7v7',
    spark: 'M10 3c1 6 2 8 8 9-6 1-7 3-8 9-1-6-2-8-8-9 6-1 7-3 8-9z M19 2v6 M16 5h6 M19 17v4 M17 19h4',
    push: 'M7 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5 M7 8v8 M7 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5 M7 14h5a5 5 0 0 0 5-5V3 M13 7l4-4 4 4',
    box: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M8 4.5l9 5',
    order: 'M4 5h3 M4 12h3 M4 19h3 M11 5h10 M11 12h10 M11 19h10',
    compass: 'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0 M16 8l-2 6-6 2 2-6z',
    file: 'M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6 M9 16h6',
    trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
    copy: 'M9 9h12v12H9z M5 15H3V3h12v2',
    paste: 'M8 5H5v16h14V5h-3 M9 3h6v4H9z M9 12h6 M9 16h6',
    duplicate: 'M8 8h13v13H8z M4 16H3V3h13v1 M11 14.5h7 M14.5 11v7',
    reset: 'M3 10a9 9 0 1 1 1 7 M3 4v6h6',
    minus: 'M4 12h16',
    plus: 'M4 12h16 M12 4v16',
    fit: 'M3 9V3h6 M15 3h6v6 M3 15v6h6 M15 21h6v-6',
    layout: 'M2 9h6v6H2z M16 3h6v6h-6z M16 15h6v6h-6z M8 12h4V6h4 M12 12v6h4',
    x: 'M6 6l12 12 M18 6 6 18',
    check: 'M4 12l5 5L20 6',
    help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4.5 2.6Q12 12.5 12 14 M12 17h.01',
    grip: 'M9 5v.1 M15 5v.1 M9 12v.1 M15 12v.1 M9 19v.1 M15 19v.1',
    warn: 'M12 3L2 21h20z M12 10v4 M12 17h.1'
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg',
      svg = document.createElementNS(ns, 'svg'),
      p = document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon ' + name);
    p.setAttribute('d', icons[name]);
    svg.append(p);
    return svg;
  }
  for (const el of document.querySelectorAll('[data-icon]')) {
    el.prepend(icon(el.dataset.icon));
    if (el.title) el.setAttribute('aria-label', el.title);
  }
  return icon;
})();
