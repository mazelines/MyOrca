'use strict';
const F = GoalFlow,
  $ = (id) => document.getElementById(id),
  icon = GoalIcons;
const canvas = $('canvas'),
  world = $('world'),
  wires = $('wires'),
  main = document.querySelector('main');
const W = 214,
  H = 116,
  ns = 'http://www.w3.org/2000/svg';
const make = (tag, cls = '', text = '') => {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
};
const pad = (i) => String(i).padStart(2, '0');
const uid = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join('');
// Graph IDs cannot contain '@'. The two routing cards only belong to the view.
const routeKey = (id) => '@' + id;
const single = (id) => new Set(id ? [id] : []);
const current = () => (selected.size === 1 ? graph.nodes.find((n) => selected.has(n.id)) : null);
const hasRoutes = () => Object.keys(routing.boxes).some((id) => selected.has(routeKey(id)));
const canRemove = () => !locked && (!!link || (selected.size > 0 && !hasRoutes()));
const number = (n) => F.plan(graph).order.findIndex((x) => x.id === n.id) + 1;
const compact = () => matchMedia('(max-width:1030px)').matches;
let graph,
  doc,
  locked = true,
  selected = new Set(),
  link = null,
  pending = null,
  gesture = null,
  mouse,
  toastTimer;
let viewport = { x: 0, y: 0, z: 1 },
  automatic = true;
let undo = [],
  redo = [],
  typing = '',
  lastEdit = 0;
let assignmentKey = null;
function message(txt) {
  clearTimeout(toastTimer);
  $('toast').textContent = txt;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3500);
}
function drawer(which = '') {
  main.className = which;
}
function badge(type) {
  const el = make('span', 'badgeIcon');
  el.dataset.tone = F.catalog[type].tone;
  el.append(icon(F.catalog[type].icon));
  return el;
}
function textPair(a, b) {
  const el = make('span');
  el.append(make('b', '', a), make('small', '', b));
  return el;
}
function buildPalette() {
  const groups = { 0: '개발', 2: '검증', 4: '개선', 6: '배포' };
  Object.entries(F.catalog).forEach(([type, t], i) => {
    if (groups[i]) $('palette').append(make('h3', '', groups[i]));
    const tile = make('button', 'tile');
    tile.type = 'button';
    tile.dataset.type = type;
    tile.title = t.prompt;
    tile.draggable = true;
    tile.append(badge(type), textPair(type, t.label), icon('grip'));
    tile.onclick = () => {
      add(type);
      drawer();
    };
    tile.ondragstart = (e) => {
      if (locked) return e.preventDefault();
      e.dataTransfer.setData('application/x-agoal', type);
      e.dataTransfer.effectAllowed = 'copy';
    };
    $('palette').append(tile);
  });
}
function rememberView() {
  if (!graph) return;
  window.orca?.document?.setViewState?.({
    viewport,
    selected: [...selected],
    automatic,
    assignmentKey: assignmentKey && { pins: assignmentKey.pins, workspace: assignmentKey.workspace },
    boxes: routing.boxes
  });
}
function transform() {
  const { x, y, z } = viewport;
  world.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + z + ')';
  const pitch = 22 * (z < 0.5 ? z * 3 : z);
  canvas.style.backgroundSize = pitch + 'px ' + pitch + 'px';
  canvas.style.backgroundPosition = x - pitch / 2 + 'px ' + (y - pitch / 2) + 'px';
  $('zoom').textContent = Math.round(z * 100) + '%';
  rememberView();
}
function fit() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight - 54;
  if (!w || h < 1) return;
  automatic = true;
  const boxes = [
    ...Object.values(routing.boxes),
    ...graph.nodes.map((n) => ({ x: n.x, y: n.y, w: W, h: H }))
  ];
  if (!graph.nodes.length) boxes.push({ x: 0, y: 0, w: 782, h: 108 });
  const l = Math.min(...boxes.map((b) => b.x)),
    t = Math.min(...boxes.map((b) => b.y)),
    dx = Math.max(...boxes.map((b) => b.x + b.w)) - l,
    dy = Math.max(...boxes.map((b) => b.y + b.h)) - t;
  const z = Math.max(0.04, Math.min(1.16, (w - (usesTurns() ? 98 : 44)) / dx, (h - 30) / dy));
  viewport = { x: (w - dx * z) / 2 - l * z, y: (h - dy * z) / 2 - t * z + 3, z };
  transform();
}
function local(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
function at(pt) {
  return { x: (pt.x - viewport.x) / viewport.z, y: (pt.y - viewport.y) / viewport.z };
}
function zoom(z, pt = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }) {
  const anchor = at(pt);
  z = Math.min(2.5, Math.max(0.04, z));
  viewport = { x: pt.x - anchor.x * z, y: pt.y - anchor.y * z, z };
  automatic = false;
  transform();
}
function focusNode(id) {
  select(id);
  const n = current();
  if (!n) return;
  const { x, y, z } = viewport;
  if (
    z < 0.7 ||
    n.x * z + x < 12 ||
    n.y * z + y < 12 ||
    (n.x + W) * z + x > canvas.clientWidth - 12 ||
    (n.y + H) * z + y > canvas.clientHeight - 62
  ) {
    const scale = Math.max(z, 1);
    viewport = {
      x: canvas.clientWidth / 2 - (n.x + W / 2) * scale,
      y: (canvas.clientHeight - 50) / 2 - (n.y + H / 2) * scale,
      z: scale
    };
    automatic = false;
    transform();
  }
}
function controls() {
  $('undo').disabled = locked || !undo.length;
  $('redo').disabled = locked || !redo.length;
  $('copyNodes').disabled = !graph.nodes.some((node) => selected.has(node.id));
  $('pasteNodes').disabled = locked;
  $('duplicate').disabled = locked || !current();
  $('remove').disabled = !canRemove();
  $('arrange').disabled = locked || !graph.nodes.length;
  $('ordered').setAttribute('aria-pressed', String(graph.mode === 'ordered'));
  $('adaptive').setAttribute('aria-pressed', String(graph.mode === 'adaptive'));
  const plan = F.plan(graph);
  $('count').textContent = graph.nodes.length + ' 노드  ·  ' + graph.edges.length + ' 연결';
  const issue = plan.error || (!graph.goal.trim() ? '작업 목표를 입력하세요.' : '');
  $('health').classList.toggle('warn', !!plan.error);
  $('health').replaceChildren(
    icon(plan.error ? 'warn' : issue ? 'target' : 'check'),
    (locked ? '읽기 전용 · ' : '') +
      (issue || (graph.mode === 'ordered' ? '연결 순서대로 진행' : '선행 조건에 따라 진행'))
  );
  $('steps').textContent = graph.nodes.length + '단계';
}
function historyEntry(viewOnly) {
  return {
    graph: viewOnly ? null : F.clone(graph),
    selected: new Set(selected),
    boxes: F.clone(routing.boxes)
  };
}
function record(key = '', before = null) {
  const now = Date.now();
  if (!key || key !== typing || now - lastEdit > 800) {
    undo.push(before || historyEntry());
    if (undo.length > 80) undo.shift();
  }
  typing = key;
  lastEdit = now;
  redo = [];
}
function write() {
  controls();
  saveTree();
}
function restore(from, to) {
  if (!from.length || locked) return;
  clearGesture();
  const entry = from.pop();
  to.push(historyEntry(!entry.graph));
  if (entry.graph) graph = entry.graph;
  selected = entry.selected;
  routing.resetPositions(entry.boxes);
  typing = '';
  link = null;
  if (entry.graph) write();
  render();
  if (automatic) fit();
}
function clearGesture() {
  if (gesture?.type === 'move' && gesture.moved) positionItems(gesture, 0, 0);
  if (gesture?.type === 'marquee') {
    $('selectionRect').hidden = true;
    canvas.classList.remove('selecting');
    paintSelection(selected);
  }
  gesture = null;
  pending = null;
  $('nodeMenu').hidden = true;
  $('nodeMenu').replaceChildren();
  canvas.querySelector('.port.pending')?.classList.remove('pending');
  canvas.querySelector('.port.destination')?.classList.remove('destination', 'invalid');
  canvas.classList.remove('panning');
  $('tip').hidden = true;
}
function add(type, point = null, source = null, connection = null) {
  if (locked || !Object.hasOwn(F.catalog, type)) return;
  if (graph.nodes.length >= F.MAX) return message('문서 하나에 최대 40개 노드를 추가할 수 있습니다.');
  const g = F.clone(graph),
    id = uid(),
    p = F.plan(g);
  const item = source ? { ...source, id } : F.node(type, id, 0, 0);
  if (point) {
    item.x = Math.round(point.x - W / 2);
    item.y = Math.round(point.y - H / 2);
    if (connection) g.edges.push(connection.side === 'out' ? [connection.id, id] : [id, connection.id]);
  } else if (link) {
    const [a, b] = link.split('>');
    g.edges = g.edges.filter((e) => e.join('>') !== link);
    g.edges.push([a, id], [id, b]);
  } else {
    for (const n of g.nodes) if (!p.next.get(n.id).length) g.edges.push([n.id, id]);
  }
  g.nodes.push(item);
  try {
    if (!point) F.arrange(g);
    F.parse(g);
  } catch (e) {
    return message(e.message);
  }
  record();
  graph = g;
  selected = single(id);
  link = null;
  clearGesture();
  write();
  render();
  if (!point) {
    fit();
    if (viewport.z < 0.56) focusNode(id);
  } else {
    automatic = false;
    if (connection) {
      // Pan just enough to keep the added node in view without changing the zoom.
      const x = item.x * viewport.z + viewport.x,
        y = item.y * viewport.z + viewport.y;
      viewport.x += Math.max(12 - x, Math.min(0, canvas.clientWidth - 12 - x - W * viewport.z));
      viewport.y += Math.max(12 - y, Math.min(0, canvas.clientHeight - 62 - y - H * viewport.z));
      transform();
    } else rememberView();
  }
}
function removeSelection() {
  if (!canRemove()) return;
  record();
  if (link) graph.edges = graph.edges.filter((e) => e.join('>') !== link);
  else {
    graph.edges = graph.edges.filter(([a, b]) => !selected.has(a) && !selected.has(b));
    graph.nodes = graph.nodes.filter((n) => !selected.has(n.id));
  }
  clearGesture();
  selected = new Set();
  link = null;
  write();
  render();
}
function connect(a, b) {
  clearGesture();
  try {
    const g = F.connect(graph, a, b);
    record();
    graph = g;
    selected = single(b);
    link = null;
    write();
  } catch (e) {
    message(e.message);
  }
  render();
}
function usesTurns() {
  return graph.edges.some(
    ([a, b]) => graph.nodes.find((n) => n.id === a).x >= graph.nodes.find((n) => n.id === b).x
  );
}
function directions() {
  const p = F.plan(graph),
    byId = new Map(graph.nodes.map((n) => [n.id, n]));
  return new Set(
    graph.nodes
      .filter((n) => {
        const rowNext = p.next
          .get(n.id)
          .map((id) => byId.get(id))
          .find((other) => Math.abs(n.y - other.y) < H);
        const rowPrev = p.prev
          .get(n.id)
          .map((id) => byId.get(id))
          .find((other) => Math.abs(n.y - other.y) < H);
        if (rowNext) return rowNext.x < n.x;
        if (rowPrev) return rowPrev.x > n.x;
        // A final lone node in a wrapped row receives the turn on the same side.
        const from = byId.get(p.prev.get(n.id)[0]);
        return from?.x === n.x && p.prev.get(from.id).some((id) => byId.get(id).x < n.x);
      })
      .map((n) => n.id)
  );
}
function wirePath(a, b) {
  const dx = Math.max(46, Math.abs(b.x - a.x) * 0.46);
  return (
    'M' +
    a.x +
    ' ' +
    a.y +
    ' C' +
    (a.x + (a.dir || 1) * dx) +
    ' ' +
    a.y +
    ' ' +
    (b.x + (b.dir || -1) * dx) +
    ' ' +
    b.y +
    ' ' +
    b.x +
    ' ' +
    b.y
  );
}
function portPoint(n, side, flip) {
  const right = (side === 'out') !== flip.has(n.id);
  return { x: n.x + (right ? W : 0), y: n.y + H / 2, dir: right ? 1 : -1 };
}
function drawWires() {
  wires.replaceChildren();
  const flip = directions();
  for (const el of $('nodes').children) el.classList.toggle('flip', flip.has(el.dataset.id));
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  function path(d, cls) {
    const e = document.createElementNS(ns, 'path');
    e.setAttribute('d', d);
    e.setAttribute('class', cls);
    wires.append(e);
    return e;
  }
  routing.draw(path);
  for (const [a, b] of graph.edges) {
    if (gesture?.type === 'rewire' && gesture.from === b) {
      const end = gesture.to ? portPoint(byId.get(gesture.to), 'in', flip) : mouse;
      path(
        wirePath(portPoint(byId.get(a), 'out', flip), end),
        'wire previewLine' + (gesture.error ? ' invalid' : '')
      );
      continue;
    }
    const from = byId.get(a),
      to = byId.get(b),
      key = a + '>' + b;
    const d = wirePath(portPoint(from, 'out', flip), portPoint(to, 'in', flip));
    const hit = path(d, 'hit');
    hit.dataset.key = key;
    const line = path(d, 'wire' + (link === key ? ' active' : ''));
    line.dataset.tone = F.catalog[from.type].tone;
    const mid = line.getTotalLength() * 0.5,
      pos = line.getPointAtLength(mid),
      dir = line.getPointAtLength(mid + 1);
    const arrow = path('M-4 -4L1 0L-4 4', 'wire');
    arrow.dataset.tone = line.dataset.tone;
    arrow.setAttribute(
      'transform',
      'translate(' +
        pos.x +
        ' ' +
        pos.y +
        ') rotate(' +
        (Math.atan2(dir.y - pos.y, dir.x - pos.x) * 180) / Math.PI +
        ')'
    );
  }
  if (pending && mouse) {
    const point = portPoint(byId.get(pending.id), pending.side, flip);
    path(pending.side === 'out' ? wirePath(point, mouse) : wirePath(mouse, point), 'wire previewLine');
  }
}
function drawNodes() {
  const plan = F.plan(graph);
  const nodes = graph.nodes.map((n) => {
    const el = make('article', 'node');
    el.dataset.id = n.id;
    el.dataset.tone = F.catalog[n.type].tone;
    el.style.left = n.x + 'px';
    el.style.top = n.y + 'px';
    el.tabIndex = 0;
    el.setAttribute('aria-label', n.type + ' ' + n.label);
    const head = make('div', 'nodeHead'),
      idx = plan.order.indexOf(n) + 1;
    head.append(badge(n.type), make('b', '', n.type), make('small', '', idx ? pad(idx) : '—'));
    const text = make('div', 'nodeText');
    text.append(
      make('strong', '', n.label || '이름 없음'),
      make('small', '', n.prompt || '지시문을 입력하세요.')
    );
    el.append(head, text);
    for (const side of ['in', 'out']) {
      const connected = (side === 'in' ? plan.prev : plan.next).get(n.id).length;
      const port = make(
        'button',
        'port ' +
          side +
          (connected ? ' linked' : '') +
          (pending?.id === n.id && pending.side === side ? ' pending' : '')
      );
      port.title =
        n.type +
        (side === 'in'
          ? ' 입력' + (connected ? ' · Shift+드래그로 입력 연결 모두 옮기기' : '')
          : ' 출력 · 빈 곳에 놓아 노드 추가');
      port.setAttribute('aria-label', port.title);
      port.dataset.side = side;
      port.disabled = locked;
      port.onclick = (e) => {
        if (e.detail === 0) startPort(n.id, side);
      };
      el.append(port);
    }
    el.onkeydown = (e) => {
      if (e.key === 'Enter' && e.target === el) {
        select(n.id);
        if (compact()) drawer('props');
      }
    };
    return el;
  });
  $('nodes').replaceChildren(...nodes);
  paintSelection(selected);
  $('empty').hidden = nodes.length > 0;
  drawWires();
}
function outline() {
  const p = F.plan(graph);
  $('sequence').replaceChildren(
    ...p.order.map((n, i) => {
      const b = make('button', 'step' + (selected.has(n.id) ? ' active' : ''));
      b.dataset.tone = F.catalog[n.type].tone;
      const prev = p.prev.get(n.id).map((id) => pad(p.order.findIndex((x) => x.id === id) + 1));
      b.append(
        make('span', '', pad(i + 1)),
        make('i'),
        n.type,
        make('small', '', prev.length ? '← ' + prev.join(', ') : '시작')
      );
      b.title = n.label;
      b.onclick = () => focusNode(n.id);
      return b;
    })
  );
}
function properties() {
  const n = current();
  $('fields').hidden = !n;
  if (n) {
    $('summary').replaceChildren(
      badge(n.type),
      textPair(n.type, '단계 ' + (number(n) ? pad(number(n)) : '—'))
    );
    for (const key of ['label', 'prompt', 'done']) $(key).value = n[key];
    $('vcsGroup').hidden = n.type !== 'Push';
    if (n.vcs) $('vcs').value = n.vcs;
  } else if (selected.size) {
    const title =
      selected.size > 1
        ? '노드 ' + selected.size + '개 선택'
        : selected.has(routeKey('projectNode'))
          ? '프로젝트'
          : '열린 세션';
    const hint = hasRoutes()
      ? '프로젝트와 열린 세션은 제목을 끌어 이동하세요.'
      : '선택한 노드를 함께 이동하거나 삭제할 수 있습니다.';
    $('summary').replaceChildren(textPair(title, locked ? '읽기 전용' : hint));
  } else {
    $('summary').replaceChildren(
      make(
        'p',
        '',
        link
          ? '라이브러리에서 클릭한 노드를 이 연결에 삽입합니다. Delete로 연결을 끊을 수 있습니다.'
          : '노드를 선택하면 지시문과 완료 기준을 편집할 수 있습니다.'
      )
    );
  }
  outline();
}
function paintSelection(ids) {
  for (const el of $('nodes').children) el.classList.toggle('selected', ids.has(el.dataset.id));
  for (const id of Object.keys(routing.boxes)) $(id).classList.toggle('selected', ids.has(routeKey(id)));
}
function select(id, edge = null) {
  selected = id instanceof Set ? id : single(id);
  link = edge;
  typing = '';
  paintSelection(selected);
  controls();
  properties();
  drawWires();
  rememberView();
}
function render() {
  $('goal').value = graph.goal;
  attachments.renderImages();
  controls();
  drawNodes();
  properties();
  rememberView();
}
function startPort(id, side) {
  if (locked) return;
  if (pending && pending.side !== side) {
    if (side === 'in') connect(pending.id, id);
    else connect(id, pending.id);
    return;
  }
  if (pending?.id === id && pending.side === side) clearGesture();
  else {
    pending = { id, side };
    $('tip').textContent =
      (side === 'in' ? '출력' : '입력') + ' 포트에 연결 · 빈 곳에 놓아 노드 추가 · Esc 취소';
    $('tip').hidden = false;
  }
  drawNodes();
}
function dismissNodeMenu() {
  if ($('nodeMenu').hidden) return;
  clearGesture();
  drawWires();
}
function nextNodePoint(drop, connection) {
  const from = graph.nodes.find((n) => n.id === connection.id);
  const dir = portPoint(from, connection.side, directions()).dir;
  const x = drop.x + (dir * W) / 2;
  const obstacles = [...graph.nodes.map((n) => ({ ...n, w: W, h: H })), ...Object.values(routing.boxes)];
  const overlaps = (x, y) =>
    obstacles.some(
      (b) =>
        x - W / 2 < b.x + b.w + 16 &&
        x + W / 2 > b.x - 16 &&
        y - H / 2 < b.y + b.h + 12 &&
        y + H / 2 > b.y - 12
    );
  // Keep the new port at the drop point where possible. Leave space for short drags.
  if (!overlaps(x, drop.y)) return { x, y: drop.y };
  const near = dir > 0 ? Math.max(x, from.x + W * 1.5 + 44) : Math.min(x, from.x - W / 2 - 44);
  for (let row = 0; row <= obstacles.length + 1; row++) {
    for (const y of [drop.y + row * (H + 32), drop.y - row * (H + 32)])
      if (!overlaps(near, y)) return { x: near, y };
  }
  return { x, y: drop.y };
}
function openNodeMenu(pos) {
  if (graph.nodes.length >= F.MAX) {
    clearGesture();
    drawWires();
    return message('트리 하나에 최대 40개 노드를 추가할 수 있습니다.');
  }
  const menu = $('nodeMenu'),
    connection = pending;
  const drop = at(pos);
  mouse = drop;
  drawWires();
  $('tip').hidden = true;
  const heading = make('div', 'menuTitle', connection.side === 'out' ? '다음 노드 연결' : '이전 노드 연결');
  heading.append(make('small', '', 'Esc 취소'));
  menu.replaceChildren(heading);
  for (const [type, template] of Object.entries(F.catalog)) {
    const choice = make('button');
    choice.type = 'button';
    choice.dataset.type = type;
    choice.setAttribute('role', 'menuitem');
    choice.title = template.prompt;
    choice.append(badge(type), make('b', '', type), make('small', '', template.label));
    choice.onclick = () => {
      if (pending !== connection || locked) return;
      const point = nextNodePoint(drop, connection);
      dismissNodeMenu();
      add(type, point, null, connection);
      canvas.focus({ preventScroll: true });
    };
    menu.append(choice);
  }
  menu.hidden = false;
  menu.scrollTop = 0;
  const x = pos.x + menu.offsetWidth + 18 <= canvas.clientWidth ? pos.x + 10 : pos.x - menu.offsetWidth - 10;
  menu.style.left = Math.max(8, Math.min(x, canvas.clientWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(pos.y - 16, canvas.clientHeight - menu.offsetHeight - 8)) + 'px';
  menu.querySelector('button').focus({ preventScroll: true });
}
$('nodeMenu').onkeydown = (e) => {
  const options = Array.from($('nodeMenu').querySelectorAll('button'));
  const i = options.indexOf(e.target);
  const index = {
    ArrowDown: (i + 1) % options.length,
    ArrowUp: (i + options.length - 1) % options.length,
    Home: 0,
    End: options.length - 1
  }[e.key];
  if (typeof index === 'number') {
    e.preventDefault();
    options[index].focus();
  } else if (e.key === 'Tab') {
    dismissNodeMenu();
  } else if (e.key !== 'Escape') e.stopPropagation();
};
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!e.target.closest('#nodeMenu')) dismissNodeMenu();
  },
  true
);
window.addEventListener('keyup', (e) => {
  if (e.key === 'Alt') canvas.classList.remove('cutting');
});
window.addEventListener('blur', () => {
  canvas.classList.remove('cutting');
  dismissNodeMenu();
  cancelPointer();
});
window.addEventListener('resize', dismissNodeMenu);
function rewireTarget(e) {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  if (!el || el.closest('.port.out')) return null;
  return el.closest('.node')?.dataset.id || null;
}
function previewInputs(e) {
  const g = gesture;
  const to = rewireTarget(e);
  if (to !== g.to) {
    canvas.querySelector('.port.destination')?.classList.remove('destination', 'invalid');
    g.to = to;
    g.error = '';
    if (to && to !== g.from) {
      try {
        F.moveInputs(graph, g.from, to);
      } catch (err) {
        g.error = err.message;
      }
      const port = document.elementFromPoint(e.clientX, e.clientY).closest('.node').querySelector('.port.in');
      port.classList.add('destination');
      port.classList.toggle('invalid', !!g.error);
    }
    $('tip').textContent = g.error || '입력 연결 ' + g.count + '개 이동 · 다른 노드에 놓기 · Esc 취소';
    $('tip').hidden = false;
  }
  drawWires();
}
function finishInputs(e, g) {
  const to = rewireTarget(e);
  clearGesture();
  if (!locked && to && to !== g.from) {
    try {
      const next = F.moveInputs(graph, g.from, to);
      record();
      graph = next;
      selected = single(to);
      link = null;
      write();
    } catch (err) {
      message(err.message);
    }
  }
  render();
}
function canvasItems() {
  const cards = $('nodes').children;
  return [
    ...graph.nodes.map((n, i) => ({ key: n.id, box: n, el: cards[i], w: W, h: H, limit: 50000 })),
    ...Object.entries(routing.boxes).map(([id, box]) => ({
      key: routeKey(id),
      box,
      el: $(id),
      w: box.w,
      h: box.h,
      route: true,
      limit: 59999
    }))
  ];
}
function previewMarquee(g, pos) {
  const rect = $('selectionRect');
  // Draw in canvas pixels so the dashed line stays crisp at every zoom level.
  Object.assign(rect.style, {
    left: Math.min(g.pos.x, pos.x) + 'px',
    top: Math.min(g.pos.y, pos.y) + 'px',
    width: Math.abs(pos.x - g.pos.x) + 'px',
    height: Math.abs(pos.y - g.pos.y) + 'px'
  });
  rect.hidden = false;
  const a = at(g.pos),
    b = at(pos);
  const left = Math.min(a.x, b.x),
    right = Math.max(a.x, b.x);
  const top = Math.min(a.y, b.y),
    bottom = Math.max(a.y, b.y);
  const ids = new Set();
  for (const { key, box, w, h } of g.items) {
    if (box.x <= right && box.x + w >= left && box.y <= bottom && box.y + h >= top) ids.add(key);
  }
  paintSelection(ids);
  $('tip').textContent = '노드 ' + ids.size + '개 선택 · Esc 취소';
  $('tip').hidden = false;
  return ids;
}
function beginMove(key, pos, toggle) {
  const already = selected.has(key);
  if (!already) select(toggle ? new Set([...selected, key]) : key);
  // Delay toggling or collapsing the selection until a click is distinguishable from a drag.
  const items = canvasItems().filter((item) => selected.has(item.key));
  for (const item of items) {
    item.x = item.box.x;
    item.y = item.box.y;
  }
  gesture = { type: 'move', key, pos, toggle, already, items, viewOnly: items.every((item) => item.route) };
}
function moveSelection(g, dx, dy) {
  if (locked && !g.viewOnly) return;
  if (!g.moved && !locked) g.before = historyEntry(g.viewOnly);
  // Clamp one shared delta, never individual nodes, so the group stays rigid.
  function delta(axis, pixels) {
    const min = Math.max(...g.items.map((item) => -item.limit - item[axis]));
    const max = Math.min(...g.items.map((item) => item.limit - item[axis]));
    return Math.max(min, Math.min(max, Math.round(pixels / viewport.z)));
  }
  positionItems(g, delta('x', dx), delta('y', dy));
  drawWires();
}
function positionItems(g, x, y) {
  for (const item of g.items) {
    item.box.x = item.x + x;
    item.box.y = item.y + y;
    item.el.style.left = item.box.x + 'px';
    item.el.style.top = item.box.y + 'px';
  }
}
function finishMove(g) {
  if (g.moved) {
    if (!g.items.some(({ box, x, y }) => box.x !== x || box.y !== y)) return;
    automatic = false;
    if (!g.before) return;
    record('', g.before);
    if (g.viewOnly) controls();
    else write();
  } else if (g.toggle && g.already) {
    const next = new Set(selected);
    next.delete(g.key);
    select(next);
  } else if (!g.toggle) {
    if (selected.size > 1) select(g.key);
    if (compact() && current()) drawer('props');
  }
}
canvas.oncontextmenu = (e) => {
  if (!e.target.closest('input,textarea,[contenteditable]')) e.preventDefault();
};
canvas.onpointerdown = (e) => {
  if (!graph || e.target.closest('.bar,#nodeMenu') || e.button > 2) return;
  if (e.button === 2) {
    if (e.target.closest('input,textarea,[contenteditable]')) return;
    e.preventDefault();
    clearGesture();
    drawWires();
    gesture = { type: 'pan', pos: local(e), x: viewport.x, y: viewport.y };
    canvas.classList.add('panning');
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  if (e.target.closest('#empty')) return;
  const route = e.target.closest('.routeNode'),
    toggle = e.ctrlKey || e.metaKey,
    pos = local(e),
    card = e.target.closest('.node'),
    port = e.target.closest('.port'),
    hit = e.target.closest('.hit');
  if (route && (e.target.closest('button,input,textarea,select') || !e.target.closest('.routeHead'))) return;
  mouse = at(pos);
  canvas.focus({ preventScroll: true });
  e.preventDefault();
  if (port && !e.button) {
    const { id } = card.dataset,
      { side } = port.dataset;
    if (e.shiftKey && side === 'in' && !locked) {
      clearGesture();
      const count = graph.edges.filter(([, b]) => b === id).length;
      if (!count) {
        drawWires();
        return message('옮길 입력 연결이 없습니다.');
      }
      gesture = { type: 'rewire', from: id, count };
      canvas.setPointerCapture(e.pointerId);
      previewInputs(e);
      return;
    }
    startPort(id, side);
    if (!pending) return;
    gesture = { type: 'wire', pos };
  } else {
    if (pending) {
      clearGesture();
      drawNodes();
    }
    if (hit && !e.button && (!toggle || e.altKey)) {
      if (e.altKey && !locked) {
        link = hit.dataset.key;
        removeSelection();
        return;
      }
      select(null, hit.dataset.key);
      return;
    }
    if ((card || route) && !e.button) {
      beginMove(route ? routeKey(route.id) : card.dataset.id, pos, toggle);
    } else if (toggle && !e.button) {
      gesture = { type: 'marquee', pos, items: canvasItems() };
      canvas.classList.add('selecting');
    } else {
      if (link) select(null);
      gesture = { type: 'pan', pos, x: viewport.x, y: viewport.y };
      canvas.classList.add('panning');
    }
  }
  canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove = (e) => {
  if (!$('nodeMenu').hidden) return;
  const pos = local(e);
  mouse = at(pos);
  if (gesture?.type === 'rewire') return previewInputs(e);
  if (pending) {
    drawWires();
    return;
  }
  if (!gesture) return;
  const g = gesture,
    dx = pos.x - g.pos.x,
    dy = pos.y - g.pos.y;
  if (!g.moved && Math.hypot(dx, dy) < 3) return;
  if (g.type === 'marquee') {
    previewMarquee(g, pos);
  } else if (g.type === 'move') {
    moveSelection(g, dx, dy);
  } else if (g.type === 'pan') {
    viewport.x = g.x + dx;
    viewport.y = g.y + dy;
    automatic = false;
    transform();
  }
  g.moved = true;
};
canvas.onpointerup = (e) => {
  const g = gesture;
  if (g?.type === 'marquee') {
    const pos = local(e);
    const ids = g.moved || Math.hypot(pos.x - g.pos.x, pos.y - g.pos.y) >= 3 ? previewMarquee(g, pos) : null;
    clearGesture();
    if (ids) select(ids);
    return;
  }
  gesture = null;
  canvas.classList.remove('panning');
  if (!g) return;
  if (g.type === 'rewire') return finishInputs(e, g);
  if (g.type === 'move') finishMove(g);
  if (g.type === 'pan' && !g.moved && e.button === 0) select(null);
  if (g.type === 'wire' && pending) {
    const target = document.elementFromPoint(e.clientX, e.clientY);
    const port = target?.closest('.port');
    if (port && port.dataset.side !== pending.side)
      startPort(port.closest('.node').dataset.id, port.dataset.side);
    else if (Math.hypot(local(e).x - g.pos.x, local(e).y - g.pos.y) > 8) {
      if (e.button === 0 && canvas.contains(target) && !target.closest('.node,.routeNode,.bar,.hit')) {
        openNodeMenu(local(e));
      } else {
        clearGesture();
        drawNodes();
      }
    }
  }
  rememberView();
};
function cancelPointer() {
  if (!gesture) return;
  clearGesture();
  drawNodes();
}
canvas.onpointercancel = canvas.onlostpointercapture = cancelPointer;
canvas.addEventListener(
  'wheel',
  (e) => {
    if (e.target.closest('#nodeMenu')) return;
    dismissNodeMenu();
    if (e.target.closest('.roster') && !e.ctrlKey) return;
    e.preventDefault();
    if (gesture) return;
    zoom(viewport.z * Math.exp(-Math.sign(e.deltaY) * 0.12), local(e));
  },
  { passive: false }
);
canvas.ondragover = (e) => {
  if (e.dataTransfer.types.includes('application/x-agoal')) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }
};
canvas.ondrop = (e) => {
  e.preventDefault();
  if (e.target.closest('.routeNode')) return;
  add(e.dataTransfer.getData('application/x-agoal'), at(local(e)));
  drawer();
};
for (const key of ['goal', 'label', 'prompt', 'done', 'vcs']) {
  $(key).oninput = () => {
    if (locked) return;
    const n = key === 'goal' ? graph : current();
    if (!n) return;
    record(key + ':' + (n.id || ''));
    n[key] = $(key).value;
    if (key === 'goal') attachments.sync();
    write();
    if (key !== 'goal') drawNodes();
  };
}
for (const mode of ['ordered', 'adaptive'])
  $(mode).onclick = () => {
    if (!locked && graph.mode !== mode) {
      record();
      graph.mode = mode;
      write();
    }
  };
$('undo').onclick = () => restore(undo, redo);
$('redo').onclick = () => restore(redo, undo);
$('fit').onclick = fit;
$('minus').onclick = () => zoom(viewport.z / 1.2);
$('plus').onclick = () => zoom(viewport.z * 1.2);
$('zoom').onclick = () => zoom(1);
// Shared across isolated editor frames without putting prompts on the OS clipboard.
const clipboardKey = 'clipboard.nodes.v1';
let copying = null;
async function copySelection() {
  if (copying) return;
  const part = F.copyNodes(graph, selected);
  try {
    copying = window.orca.storage.set(clipboardKey, part);
    await copying;
    message('목표 노드 ' + part.nodes.length + '개 복사 · Ctrl+V로 붙여넣기');
  } catch {
    message('노드를 복사할 수 없습니다. 플러그인 저장 공간을 확인하세요.');
  } finally {
    copying = null;
  }
}
function pasteOffset(nodes) {
  const left = Math.min(...nodes.map((n) => n.x)),
    top = Math.min(...nodes.map((n) => n.y));
  const width = Math.max(...nodes.map((n) => n.x)) + W - left;
  const height = Math.max(...nodes.map((n) => n.y)) + H - top;
  const center =
    canvas.matches(':hover') && mouse
      ? mouse
      : at({ x: canvas.clientWidth / 2, y: (canvas.clientHeight - 54) / 2 });
  const origin = { x: Math.round(center.x - width / 2 - left), y: Math.round(center.y - height / 2 - top) };
  const boxes = [...graph.nodes.map(({ x, y }) => ({ x, y, w: W, h: H })), ...Object.values(routing.boxes)];
  // Shift the entire group as one unit, keeping every internal relative position.
  const available = (dx, dy) =>
    nodes.every((n) => {
      const x = n.x + dx,
        y = n.y + dy;
      return (
        Math.abs(x) <= 50000 &&
        Math.abs(y) <= 50000 &&
        boxes.every(
          (b) => x + W + 16 <= b.x || x >= b.x + b.w + 16 || y + H + 16 <= b.y || y >= b.y + b.h + 16
        )
      );
    });
  for (let radius = 0; radius <= boxes.length + 1; radius++) {
    for (let i = -radius; i <= radius; i++) {
      for (const [col, row] of [
        [i, radius],
        [radius, i],
        [i, -radius],
        [-radius, i]
      ]) {
        const x = origin.x + col * (W + 28),
          y = origin.y + row * (H + 28);
        if (available(x, y)) return { x, y };
      }
    }
  }
  throw Error('빈 공간으로 이동한 뒤 다시 붙여넣으세요.');
}
async function pasteSelection() {
  if (locked || gesture || $('pasteNodes').disabled) return;
  const target = graph;
  $('pasteNodes').disabled = true;
  try {
    if (copying) await copying;
    const value = await window.orca.storage.get(clipboardKey);
    if (target !== graph || locked || gesture || document.querySelector('dialog[open]')) return;
    if (!value) return message('먼저 목표 노드를 Ctrl+C로 복사하세요.');
    const part = F.nodeFragment(value);
    const result = F.pasteNodes(graph, part, pasteOffset(part.nodes), uid);
    record();
    clearGesture();
    graph = result.graph;
    selected = result.selected;
    link = null;
    write();
    render();
    if (
      automatic ||
      graph.nodes.some(
        (n) =>
          selected.has(n.id) &&
          (n.x * viewport.z + viewport.x < 0 ||
            n.y * viewport.z + viewport.y < 0 ||
            (n.x + W) * viewport.z + viewport.x > canvas.clientWidth ||
            (n.y + H) * viewport.z + viewport.y > canvas.clientHeight - 54)
      )
    )
      fit();
    canvas.focus({ preventScroll: true });
    message('노드 ' + selected.size + '개 붙여넣기 · Ctrl+Z로 취소');
  } catch (error) {
    message(error.message || '노드를 붙여넣지 못했습니다.');
  } finally {
    $('pasteNodes').disabled = locked;
  }
}
$('copyNodes').onclick = copySelection;
$('pasteNodes').onclick = pasteSelection;
$('duplicate').onclick = () => {
  const n = current();
  if (n) add(n.type, { x: n.x + W / 2 + 28, y: n.y + H / 2 + H + 24 }, n);
};
$('remove').onclick = removeSelection;
$('reset').onclick = () => {
  const n = current();
  if (!n || locked) return;
  record();
  n.prompt = F.catalog[n.type].prompt;
  n.done = F.catalog[n.type].done;
  write();
  render();
};
$('arrange').onclick = () => {
  try {
    const next = F.arrange(F.clone(graph));
    record();
    graph = next;
    routing.resetPositions();
    write();
    render();
    fit();
  } catch (e) {
    message(e.message);
  }
};
$('openLib').onclick = () => drawer('lib');
$('openProps').onclick = () => drawer('props');
$('shade').onclick = () => drawer();
for (const b of document.querySelectorAll('.closeDrawer')) b.onclick = () => drawer();
document.addEventListener('keydown', (e) => {
  if (!graph || document.querySelector('dialog[open]')) return;
  if (e.key === 'Alt' && !locked) canvas.classList.add('cutting');
  if (!$('nodeMenu').hidden && e.key === 'Escape') {
    e.preventDefault();
    dismissNodeMenu();
    canvas.focus({ preventScroll: true });
    return;
  }
  if (e.key === 'Escape') {
    clearGesture();
    drawer();
    drawNodes();
    return;
  }
  if (gesture || e.isComposing || e.target.closest('input,textarea,select,[contenteditable]')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (k === 'c' || k === 'v')) {
    if (k === 'c' && !window.getSelection()?.isCollapsed) return;
    const button = $(k === 'c' ? 'copyNodes' : 'pasteNodes');
    if (button.disabled) return;
    e.preventDefault();
    if (!e.repeat) button.click();
    return;
  }
  if (e.target.closest('.routeNode')) return;
  if (e.ctrlKey || e.metaKey) {
    if (k === 'z' || k === 'y') {
      e.preventDefault();
      (k === 'y' || e.shiftKey ? $('redo') : $('undo')).click();
    }
  } else if (k === 'delete' || k === 'backspace') {
    e.preventDefault();
    removeSelection();
  } else if (k === 'f') fit();
});
