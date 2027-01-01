'use strict';
// Project registration belongs to the document. Recipients belong to the live tab.
const routing = (() => {
  const boxes = {
    projectNode: { x: 0, y: -268, w: 304, h: 212 },
    sessionNode: { x: 382, y: -268, w: 400, h: 212 }
  };
  let sessions = [],
    groups = new Map(),
    scope = 'one',
    workspace = '',
    targets = [],
    serial = 0,
    loading = false,
    problem = '',
    pins = [];
  const states = { working: '작업 중', blocked: '확인 필요', waiting: '대기 중', done: '응답 완료' };
  const providers = {
    codex: 'Codex',
    claude: 'Claude',
    copilot: 'Copilot',
    gemini: 'Gemini',
    antigravity: 'Antigravity',
    'qwen-code': 'Qwen Code'
  };
  function name(s) {
    return providers[s.agent] || s.agent || 'Agent';
  }
  function identity(s) {
    return name(s) + ' · ' + s.title + ' · ' + s.id.slice(-8);
  }
  function group() {
    return groups.get(workspace) || [];
  }
  function treeKey(s) {
    return 'one:' + s.tree;
  }
  function markTrees() {
    for (const el of $('candidates').children) {
      if (!el.dataset.tree) continue;
      const flow = trees.get(el.dataset.tree)?.flow;
      el.querySelector('.treeCount').textContent = flow ? flow.nodes.length + '단계' : '';
    }
  }
  function summary() {
    if (!targets.length) return '수신 에이전트 지정';
    return scope === 'workspace'
      ? '전체 ' + targets.length + '개 · ' + targets[0].project
      : identity(targets[0]);
  }
  function remember() {
    if (!loading) {
      assignmentKey = { workspace, scope, keys: targets.map((s) => s.key), pins };
      switchTree(
        !targets.length ? '' : scope === 'workspace' ? 'workspace:' + workspace : treeKey(targets[0])
      );
    }
    rememberView();
  }
  function changeProjects(next, active) {
    const sameProject = active === workspace;
    const changed = !sameProject || next.length !== pins.length || next.some((k, i) => k !== pins[i]);
    pins = next;
    workspace = active;
    if (changed) saveDocument();
    if (sameProject && !loading && !problem && groups.has(active)) {
      // Unpinning a different project does not invalidate the current session roster.
      for (const key of groups.keys()) if (!pins.includes(key)) groups.delete(key);
      update();
      return;
    }
    assignmentKey = sameProject ? { ...assignmentKey, pins } : { pins, workspace };
    if (!sameProject) switchTree('');
    load();
  }
  function register(key) {
    if (!F.validWorkspace(key)) return;
    if (!pins.includes(key) && pins.length >= F.MAX_PROJECTS)
      return message('프로젝트는 최대 ' + F.MAX_PROJECTS + '개까지 등록할 수 있습니다.');
    $('filter').value = '';
    changeProjects([key, ...pins.filter((k) => k !== key)], key);
  }
  function projectList() {
    const rows = [];
    const counts = new Map();
    for (const [p] of groups.values()) counts.set(p.project, (counts.get(p.project) || 0) + 1);
    for (const key of pins) {
      const list = groups.get(key);
      const project = list?.[0].project;
      const el = make('button', 'projectRow');
      el.disabled = loading || !list;
      el.setAttribute('aria-pressed', String(!!list && workspace === key));
      const repeated = counts.get(project) > 1;
      const title = !list
        ? (loading ? '조회 중…' : '확인 필요') + ' · ' + key.slice(-6)
        : project + (repeated ? ' · ' + key.slice(-6) : '');
      el.title = list ? title : '이 PC에서 프로젝트를 확인할 수 없습니다. 새로고침하거나 다시 등록하세요.';
      el.append(make('span', '', title), make('small', '', list && workspace === key ? '선택됨' : ''));
      el.onclick = () => {
        if (workspace === key) return;
        changeProjects(pins, key);
      };
      const wrap = make('div', 'projectItem'),
        remove = make('button', 'square');
      remove.title = '캔버스에서 등록 해제';
      remove.append(icon('x'));
      remove.disabled = loading;
      remove.onclick = () => {
        const next = pins.filter((k) => k !== key);
        changeProjects(next, workspace === key ? next[0] || '' : workspace);
      };
      wrap.append(el, remove);
      rows.push(wrap);
    }
    $('projectCount').textContent = loading ? '…' : rows.length + '개';
    $('projects').replaceChildren(
      ...(rows.length
        ? rows
        : [
            make(
              'p',
              '',
              loading
                ? '조회 중…'
                : problem || '＋ 등록을 누른 뒤 왼쪽 프로젝트 이름 옆의 손잡이를 여기로 끌어 놓으세요.'
            )
          ])
    );
  }
  function update() {
    projectList();
    const rows = group().filter((s) => s.id),
      whole = scope === 'workspace';
    $('sessionCount').textContent = rows.length ? targets.length + ' / ' + rows.length + '개 선택' : '';
    $('sessionNode').classList.toggle('bound', targets.length > 0);
    $('all').disabled = $('one').disabled = !rows.length || loading;
    $('refresh').disabled = loading;
    $('one').setAttribute('aria-pressed', String(!whole));
    $('all').setAttribute('aria-pressed', String(whole));
    $('all').textContent = '프로젝트 전체' + (rows.length ? ' (' + rows.length + ')' : '');
    $('pickProject').disabled = loading;
    $('targetSummary').textContent = summary();
    $('locate').title = targets.length ? targets.map(identity).join('\n') : '수신 에이전트 지정';
    $('locate').classList.toggle('bound', targets.length > 0);
    const buttons = rows.map((s) => {
      const b = make('button', 'sessionRow');
      b.setAttribute('aria-pressed', String(targets.some((t) => t.key === s.key)));
      const state = states[s.state] || s.state;
      b.title = [s.project, s.branch, name(s), s.title, state, s.id].filter(Boolean).join('\n');
      b.dataset.tree = treeKey(s);
      b.append(
        make('i', 'choice'),
        textPair(s.title, [s.branch, name(s), state, s.id.slice(-8)].filter(Boolean).join(' · ')),
        make('small', 'treeCount')
      );
      b.disabled = loading;
      b.onclick = () => {
        const was = scope === 'one' && targets[0] === s;
        scope = 'one';
        targets = was ? [] : [s];
        update();
      };
      return b;
    });
    $('candidates').replaceChildren(
      ...(buttons.length
        ? buttons
        : [
            make(
              'p',
              '',
              loading
                ? '로컬 채팅 조회 중…'
                : problem ||
                    (workspace
                      ? '열린 로컬 채팅이 없습니다. 세션을 열고 새로고침하세요.'
                      : '왼쪽 프로젝트를 선택하면 열린 채팅이 표시됩니다.')
            )
          ])
    );
    markTrees();
    remember();
    drawWires();
  }
  function changeScope(next) {
    if (loading || !group().length) return;
    if (next === scope && next === 'one') return;
    scope = next;
    targets = scope === 'workspace' ? group().filter((s) => s.id) : [];
    update();
  }
  async function load(saved = assignmentKey) {
    const run = ++serial;
    loading = true;
    problem = '';
    targets = [];
    groups = new Map();
    sessions = [];
    scope = 'one';
    update();
    try {
      const response = pins.length
        ? await rpc('sessions', { ids: [], pins, workspace })
        : { sessions: [], projects: [] };
      if (run !== serial) return;
      if (!Array.isArray(response.sessions) || !Array.isArray(response.projects)) throw Error();
      sessions = response.sessions.filter((s) => s.workspace === workspace && s.id);
      for (const p of response.projects) {
        if (!pins.includes(p.workspace)) continue;
        groups.set(
          p.workspace,
          p.workspace === workspace && sessions.length
            ? sessions.map((s) => ({ ...s, project: p.project }))
            : [p]
        );
      }
      if (workspace && !groups.has(workspace))
        problem = '저장된 프로젝트를 찾을 수 없습니다. 새로고침하거나 다시 등록하세요.';
      else if (response.sessionsUnavailable) problem = '세션 조회 실패 · 새로고침해 주세요.';
      if (saved && groups.has(workspace)) {
        const keys = Array.isArray(saved.keys) ? saved.keys : [];
        const next = group().filter((s) => keys.includes(s.key));
        if (
          keys.length &&
          next.length === keys.length &&
          (saved.scope === 'workspace' ? group().length === keys.length : keys.length === 1)
        ) {
          targets = next;
          scope = saved.scope === 'workspace' ? 'workspace' : 'one';
        }
      }
      if (saved?.keys?.length && !targets.length)
        message('세션 구성이 달라졌습니다. 대상을 다시 선택하세요.');
    } catch {
      if (run !== serial) return;
      groups.clear();
      problem = '세션 조회 실패 · 새로고침해 주세요.';
    }
    if (run !== serial) return;
    loading = false;
    update();
    for (const id of ['projects', 'candidates']) {
      const list = $(id),
        el = list.querySelector('[aria-pressed=true]');
      if (el) list.scrollTop = el.offsetTop - list.offsetTop;
    }
  }
  function resetPositions(saved) {
    const top = Math.min(0, ...graph.nodes.map((n) => n.y)) - 268;
    const left = Math.min(0, ...graph.nodes.map((n) => n.x));
    for (const [id, box] of Object.entries(boxes)) {
      const p = saved?.[id];
      if ([p?.x, p?.y].every((v) => Number.isFinite(v) && Math.abs(v) < 60000)) {
        box.x = p.x;
        box.y = p.y;
      } else {
        box.x = left + (id === 'sessionNode' ? 382 : 0);
        box.y = top;
      }
      place(id);
    }
  }
  function place(id) {
    const box = boxes[id];
    Object.assign($(id).style, {
      left: box.x + 'px',
      top: box.y + 'px',
      width: box.w + 'px',
      height: box.h + 'px'
    });
  }
  function draw(path) {
    const a = boxes.projectNode,
      b = boxes.sessionNode;
    const wire = path(
      wirePath({ x: a.x + a.w, y: a.y + a.h / 2 }, { x: b.x, y: b.y + b.h / 2 }),
      'routeLine' + (workspace ? ' ready' : '')
    );
    const pos = wire.getPointAtLength(wire.getTotalLength() / 2);
    path('M-4 -5L2 0L-4 5', 'routeLine ready').setAttribute(
      'transform',
      'translate(' + pos.x + ' ' + pos.y + ')'
    );
    const startX = b.x + b.w / 2,
      startY = b.y + b.h;
    for (const n of graph.nodes.filter((n) => !graph.edges.some((e) => e[1] === n.id))) {
      const endX = n.x + W / 2;
      const middle = startY + Math.max(20, Math.min(34, (n.y - startY) / 2));
      const sign = Math.sign(endX - startX);
      const r = Math.min(Math.abs(endX - startX) / 2, 16);
      const dir = n.y > middle ? 1 : -1;
      const d =
        'M' +
        startX +
        ' ' +
        startY +
        ' V' +
        (middle - r) +
        ' Q' +
        startX +
        ' ' +
        middle +
        ' ' +
        (startX + sign * r) +
        ' ' +
        middle +
        ' H' +
        (endX - sign * r) +
        ' Q' +
        endX +
        ' ' +
        middle +
        ' ' +
        endX +
        ' ' +
        (middle + dir * r) +
        ' V' +
        (n.y - 3);
      path(d, 'routeLine' + (targets.length ? ' ready' : ''));
      path('M-5 -8L0 -2L5 -8', 'routeLine arrow').setAttribute(
        'transform',
        'translate(' + endX + ' ' + n.y + ')'
      );
    }
  }
  function focus() {
    const a = boxes.projectNode,
      b = boxes.sessionNode;
    const minX = Math.min(a.x, b.x),
      minY = Math.min(a.y, b.y);
    const dx = Math.max(a.x + a.w, b.x + b.w) - minX,
      dy = Math.max(a.y + a.h, b.y + b.h) - minY;
    const z = Math.max(0.1, Math.min(1.25, (canvas.clientWidth - 44) / dx, (canvas.clientHeight - 90) / dy));
    viewport = {
      z,
      x: (canvas.clientWidth - z * dx) / 2 - minX * z,
      y: Math.max(12, (canvas.clientHeight - 56 - dy * z) / 2) - minY * z
    };
    automatic = false;
    transform();
    $('sessionNode').animate([{ outline: '3px solid var(--main)' }, { outline: '3px solid transparent' }], {
      duration: 900
    });
  }
  let searchTimer,
    searchRun = 0;
  $('filter').oninput = () => {
    const q = $('filter').value.trim(),
      seq = ++searchRun;
    clearTimeout(searchTimer);
    if (!q) return projectList();
    $('projects').replaceChildren(make('p', '', '검색 중…'));
    searchTimer = setTimeout(async () => {
      try {
        const result = await rpc('projects.search', { query: q });
        if (seq !== searchRun || $('filter').value.trim() !== q) return;
        const rows = result.projects.map((p) => {
          const el = make('button', 'projectRow');
          el.title = p.root;
          const title = textPair(p.project, p.root);
          title.className = 'choiceName';
          el.append(title, icon('plus'));
          el.onclick = () => register(p.workspace);
          return el;
        });
        $('projects').replaceChildren(
          ...(rows.length ? rows : [make('p', '', '일치하는 프로젝트가 없습니다.')])
        );
      } catch {
        if (seq === searchRun)
          $('projects').replaceChildren(make('p', '', '프로젝트를 조회하지 못했습니다.'));
      }
    }, 220);
  };
  $('one').onclick = () => changeScope('one');
  $('all').onclick = () => changeScope('workspace');
  $('refresh').onclick = () => load();
  $('locate').onclick = focus;
  // Sidebar project headers use pointer capture for sorting, not HTML DataTransfer.
  // A registration is scoped to a single visible marker and expires in the worker.
  let pick = null;
  function cancelPick() {
    if (!pick) return;
    const { token, area, timer } = pick;
    pick = null;
    clearTimeout(timer);
    area.remove();
    $('projectNode').classList.remove('picking', 'over');
    $('pickPrompt').hidden = true;
    $('pickProject').textContent = '＋ 등록';
    $('pickProject').setAttribute('aria-pressed', 'false');
    $('pickProject').title = 'Orca 왼쪽 프로젝트 이름 옆에 드래그 손잡이 표시';
    rpc('projects.pickStatus', { token, cancel: true }).catch(() => {});
  }
  async function readPick(token, first = false) {
    try {
      const result = await rpc(first ? 'projects.pick' : 'projects.pickStatus', { token });
      if (pick?.token !== token) return;
      if (result.error || result.state === 'cancel') {
        cancelPick();
        message(result.error || '프로젝트 등록 모드를 종료했습니다.');
        return;
      }
      if (result.state === 'drop') {
        cancelPick();
        register(result.key);
        return;
      }
      $('projectNode').classList.toggle('over', result.state === 'drag');
      if (result.state === 'drag') $('pickPrompt').textContent = '이곳에 놓아 등록하세요.';
      if (result.state === 'ready')
        $('pickPrompt').textContent = result.count
          ? 'Orca 왼쪽 프로젝트 이름 옆의\n민트색 손잡이 ⠿ 를\n이 노드로 끌어 놓으세요.'
          : '왼쪽에 프로젝트 이름이 보이도록 스크롤하세요. 같은 이름이 여러 개면 검색을 이용하세요.';
      pick.timer = setTimeout(() => readPick(token), 300);
    } catch {
      if (pick?.token === token) {
        cancelPick();
        message('프로젝트 손잡이를 열지 못했습니다. 이름으로 검색해 주세요.');
      }
    }
  }
  $('pickProject').onclick = () => {
    if (pick) return cancelPick();
    if (loading) return;
    clearGesture();
    clearTimeout(searchTimer);
    searchRun++;
    $('filter').value = '';
    projectList();
    const rect = $('projectNode').getBoundingClientRect(),
      bounds = canvas.getBoundingClientRect();
    if (
      viewport.z < 0.7 ||
      rect.left < bounds.left ||
      rect.top < bounds.top ||
      rect.bottom > bounds.bottom ||
      rect.right > bounds.right
    )
      focus();
    const token = uid(),
      area = make('div', 'pickArea');
    area.id = 'agoal-drop-' + token;
    area.setAttribute('role', 'region');
    area.setAttribute('aria-label', '프로젝트 드롭 영역');
    $('projectNode').append(area);
    $('projectNode').classList.add('picking');
    $('pickPrompt').hidden = false;
    $('pickPrompt').textContent = '프로젝트 손잡이를 준비하고 있습니다…';
    $('pickProject').textContent = '등록 취소';
    $('pickProject').setAttribute('aria-pressed', 'true');
    $('pickProject').title = '등록 취소 (Esc)';
    pick = { token, area };
    readPick(token, true);
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') cancelPick();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelPick();
  });
  window.addEventListener('pagehide', cancelPick);
  return {
    cancelPick,
    boxes,
    resetPositions,
    place,
    draw,
    load,
    restore(saved) {
      clearTimeout(searchTimer);
      searchRun++;
      $('filter').value = '';
      pins = saved?.pins || [];
      workspace = saved?.workspace || '';
      return load(saved);
    },
    registration() {
      return { pins: [...pins], workspace };
    },
    focus,
    name,
    identity,
    summary,
    markTrees,
    project() {
      return !loading && workspace && group().length ? { workspace, project: group()[0].project } : null;
    },
    snapshot() {
      return !loading && targets.length ? { workspace, scope, targets: [...targets] } : null;
    }
  };
})();
