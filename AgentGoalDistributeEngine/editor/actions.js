'use strict';
const templatePrefix = 'design.';
let staged = null,
  destination = null,
  busy = false,
  sent = false,
  tickets = [];
let base,
  documentVersion = 1,
  activeTree = '',
  trees = new Map();
function currentDocument() {
  const projects = routing.registration();
  // Once upgraded, keep explicit empty pins so a removed registration stays removed.
  if (trees.size || projects.pins.length) documentVersion = 2;
  return documentVersion === 2 ? { version: 2, base, trees: [...trees.values()], ...projects } : base;
}
function saveDocument() {
  if (locked) return;
  doc.change(JSON.stringify(attachments.documentWithImages(currentDocument())) + '\n');
}
function saveTree() {
  if (!activeTree) base = F.clone(graph);
  else {
    const row = trees.get(activeTree);
    trees.set(activeTree, {
      key: activeTree,
      workspace: routing.project()?.workspace || row?.workspace || assignmentKey?.workspace,
      name: row?.name || routing.summary(),
      flow: F.clone(graph)
    });
  }
  saveDocument();
  routing.markTrees();
}
function switchTree(key) {
  if (key === activeTree) return;
  activeTree = key;
  const stored = trees.get(key);
  // The first assignee can take over a draft composed before choosing a session.
  graph = F.clone(stored?.flow || (key && trees.size ? F.preset(0) : base));
  clearGesture();
  link = null;
  selected = single(graph.nodes[0]?.id);
  typing = '';
  undo = [];
  redo = [];
  render();
  if (automatic) fit();
}
function treeMenu() {
  const container = $('trees');
  container.replaceChildren();
  if (!trees.size) return;
  container.append(
    make('h3', '', '문서의 세션별 트리'),
    make('p', '', '선택한 트리의 목표와 단계를 현재 대상에 복사합니다. 수신자는 바뀌지 않습니다.')
  );
  for (const row of trees.values()) {
    const button = make('button', 'savedTree');
    button.disabled = locked || activeTree === row.key;
    button.append(
      textPair(row.name, (row.flow.goal || '목표 미입력') + ' · ' + row.flow.nodes.length + '단계')
    );
    button.onclick = () => {
      record();
      graph = F.clone(row.flow);
      clearGesture();
      link = null;
      selected = single(graph.nodes[0]?.id);
      write();
      render();
      fit();
      $('libraryDialog').close();
    };
    container.append(button);
  }
}
function showDialog(id) {
  drawer();
  $(id).showModal();
}
for (const b of document.querySelectorAll('dialog .close')) b.onclick = () => b.closest('dialog').close();
$('help').onclick = () => showDialog('guide');
function applyTemplate(input) {
  if (locked) return;
  const next = F.parse(input);
  next.goal = graph.goal;
  delete next.images;
  if (graph.images) next.images = F.clone(graph.images);
  clearGesture();
  record();
  graph = next;
  link = null;
  selected = single(graph.nodes[0]?.id);
  write();
  render();
  fit();
  $('libraryDialog').close();
}
$('starter').onclick = () => applyTemplate(F.preset(0));
$('rebuild').onclick = () => {
  if (locked) return;
  applyTemplate(F.preset(0));
  message('현재 트리를 기본 4단계로 다시 구성했습니다. Ctrl+Z로 되돌릴 수 있습니다.');
};
function templateItem(name, value, key) {
  const row = make('div', 'item'),
    open = make('button');
  const sequence = F.plan(value).order.map((n) => n.type);
  open.append(textPair(name, sequence.length ? sequence.join('  →  ') : '처음부터 직접 구성'));
  open.disabled = locked;
  open.onclick = () => applyTemplate(value);
  row.append(open);
  if (key) {
    const del = make('button', 'square');
    del.append(icon('trash'));
    del.title = '템플릿 삭제';
    del.setAttribute('aria-label', del.title);
    del.onclick = async () => {
      if (!del.dataset.confirm) {
        del.dataset.confirm = 'yes';
        del.className = 'warn';
        del.textContent = '삭제 확인';
        return;
      }
      try {
        await window.orca.storage.delete(key);
        row.remove();
      } catch {
        $('templateNote').textContent = '삭제하지 못했습니다.';
      }
    };
    row.append(del);
  }
  return row;
}
async function savedTemplates() {
  $('mine').replaceChildren();
  try {
    const store = window.orca.storage;
    const keys = (await store.keys()).filter((k) => k.startsWith(templatePrefix));
    const items = await Promise.all(
      keys.map(async (key) => {
        const record = await store.get(key);
        if (!record) return null;
        try {
          return templateItem(record.name, F.parse(record.flow), key);
        } catch {
          return null;
        }
      })
    );
    $('mine').replaceChildren(...items.filter(Boolean));
  } catch {
    $('templateNote').textContent = '템플릿 저장소를 읽지 못했습니다.';
  }
}
$('templates').onclick = () => {
  $('templateNote').textContent = '';
  $('templateName').value = '';
  $('builtins').replaceChildren(...F.presets.map(([name], i) => templateItem(name, F.preset(i))));
  showDialog('libraryDialog');
  treeMenu();
  savedTemplates();
};
$('saveTemplate').onclick = async () => {
  const name = $('templateName').value.trim(),
    note = $('templateNote');
  if (!name) {
    note.textContent = '템플릿 이름을 입력하세요.';
    return;
  }
  try {
    const flow = F.parse(graph);
    flow.goal = '';
    delete flow.images;
    $('saveTemplate').disabled = true;
    await window.orca.storage.set(templatePrefix + uid(), { name, flow });
    $('templateName').value = '';
    note.textContent = name + ' 저장 완료';
    await savedTemplates();
  } catch {
    note.textContent = '저장하지 못했습니다. 저장 공간을 확인하세요.';
  } finally {
    $('saveTemplate').disabled = false;
  }
};
let saveRequest = null,
  saving = false,
  saveRound = 0,
  nameDelay;
const savedNames = new Map();
function forProject(key) {
  const row = activeTree
    ? { key: activeTree, workspace: key, name: routing.summary(), flow: F.clone(graph) }
    : null;
  const selectedTrees = [...trees.values()].filter((t) => t.workspace === key && t.key !== activeTree);
  if (row) selectedTrees.push(row);
  // Do not export another project's working draft or session identity.
  return F.projectDocument(F.clone(graph), selectedTrees, key);
}
function resetSaveChoice() {
  clearTimeout(nameDelay);
  saveRound++;
  saveRequest = null;
  $('saveNotice').hidden = $('saveAs').hidden = true;
  $('saveResult').textContent = '';
  $('saveResult').classList.remove('warning');
  $('saveConfirm').textContent = '저장';
  $('saveConfirm').disabled = true;
  $('saveConfirm').hidden = false;
}
function saveError(text) {
  $('saveResult').textContent = text;
  $('saveResult').classList.add('warning');
  $('saveConfirm').textContent = '다시 확인';
  $('saveConfirm').disabled = false;
}
async function prepareSave() {
  resetSaveChoice();
  const round = saveRound,
    project = routing.project();
  const name = $('saveName')
    .value.trim()
    .replace(/\.agoal$/i, '');
  if (!project || !name) {
    $('savePath').textContent = project ? '파일 이름을 입력하세요.' : '먼저 프로젝트를 지정하세요.';
    return;
  }
  $('savePath').textContent = '저장 경로 확인 중…';
  try {
    const r = await rpc('project.prepare', { workspace: project.workspace, name });
    if (round !== saveRound || !$('saveDialog').open) return;
    if (r.error) {
      $('savePath').textContent = '';
      return saveError(r.error);
    }
    // An older worker would commit and push on project.save.
    if (r.stageOnly !== true) {
      $('savePath').textContent = '저장 정책이 다릅니다. 플러그인을 업데이트하고 탭을 다시 열어 주세요.';
      return;
    }
    $('savePath').textContent = r.file;
    const warnings = [];
    if (r.exists) {
      warnings.push(
        r.staged
          ? '덮어쓰면 기존 파일과 이 파일의 스테이징 내용이 함께 바뀝니다.'
          : '같은 이름의 파일이 있습니다. 덮어쓰면 기존 내용이 바뀝니다.'
      );
    }
    if (r.warning) warnings.push(r.warning);
    $('saveNotice').textContent = warnings.join('\n');
    $('saveNotice').hidden = !warnings.length;
    $('saveAs').hidden = !r.exists;
    $('saveConfirm').textContent = r.exists ? '덮어쓰기' : '저장';
    saveRequest = { name, workspace: project.workspace, token: r.token, overwrite: r.exists };
    $('saveConfirm').disabled = false;
  } catch {
    if (round === saveRound) saveError('프로젝트 정보를 읽을 수 없습니다.');
  }
}
$('export').onclick = () => {
  if (attachments.loading) return message('이미지 처리가 끝난 뒤 저장하세요.');
  const p = routing.project();
  if (!p) {
    routing.focus();
    return message('저장할 프로젝트를 먼저 지정하세요.');
  }
  $('saveTarget').textContent = p.project;
  $('saveCancel').textContent = '저장 안 함';
  $('saveName').disabled = false;
  $('saveName').value = savedNames.get(p.workspace) || 'workflow';
  showDialog('saveDialog');
  prepareSave();
};
$('saveName').oninput = () => {
  resetSaveChoice();
  $('savePath').textContent = '';
  nameDelay = setTimeout(prepareSave, 250);
};
$('saveAs').onclick = () => {
  $('saveName').value = '';
  prepareSave();
  $('saveName').focus();
};
$('saveDialog').oncancel = (e) => {
  if (saving) e.preventDefault();
};
$('saveDialog').onclose = () => {
  saveRound++;
  clearTimeout(nameDelay);
  saveRequest = null;
};
$('saveConfirm').onclick = async () => {
  if (saving) return;
  const request = saveRequest;
  if (!request || request.workspace !== routing.project()?.workspace) return prepareSave();
  saving = true;
  saveRequest = null;
  $('saveName').disabled = $('saveConfirm').disabled = $('saveAs').disabled = true;
  for (const b of $('saveDialog').querySelectorAll('.close')) b.disabled = true;
  $('saveResult').textContent = '파일 저장 및 스테이징 중…';
  try {
    const data = forProject(request.workspace);
    const transfer = await attachments.upload(data);
    const r = await window.orca.plugin.request(
      'project.save',
      { ...request, confirmed: true, data, ...transfer },
      { timeoutMs: 60000 }
    );
    if (r.error) return saveError(r.error);
    if (!r.saved) return saveError('저장 결과를 확인할 수 없습니다. 파일을 확인하세요.');
    savedNames.set(request.workspace, request.name);
    $('saveConfirm').hidden = $('saveAs').hidden = $('saveNotice').hidden = true;
    $('saveCancel').textContent = '닫기';
    $('saveResult').classList.toggle('warning', !!r.warning);
    $('saveResult').textContent = r.warning
      ? '파일 저장 완료 · 스테이징을 확인하세요.\n' + r.warning
      : r.staged
        ? '저장 및 스테이징 완료'
        : '저장 완료 · 스테이징할 변경 사항이 없습니다.';
    $('saveCancel').disabled = false;
    $('saveCancel').focus();
  } catch {
    saveError('저장 결과를 확인할 수 없습니다. 파일과 Git 상태를 확인하세요.');
  } finally {
    saving = false;
    $('saveName').disabled = $('saveConfirm').hidden;
    $('saveAs').disabled = false;
    for (const b of $('saveDialog').querySelectorAll('.close')) b.disabled = false;
  }
};
const rpc = (name, data = null) => window.orca.plugin.request(name, data, { timeoutMs: 35000 });
function updateConfirmation() {
  $('confirm').disabled =
    busy ||
    sent ||
    !destination ||
    (!$('consent').hidden && !$('allowPush').checked) ||
    (!$('groupConsent').hidden && !$('allowAll').checked);
  for (const id of ['allowPush', 'allowAll', 'changeTarget']) $(id).disabled = busy || sent;
  for (const b of $('sendDialog').querySelectorAll('.close')) b.disabled = busy;
}
function chooseTarget() {
  if (busy) return;
  $('sendDialog').close();
  drawer();
  routing.focus();
  message('프로젝트와 수신 세션을 캔버스에서 선택하세요.');
}
let reviewing = false;
async function preview(copyOnly) {
  if (reviewing) return;
  if (attachments.loading) return message('이미지 처리가 끝난 뒤 지시문을 확인하세요.');
  destination = routing.snapshot();
  if (!copyOnly && !destination) return chooseTarget();
  const owner = graph;
  reviewing = true;
  try {
    staged = F.parse(graph);
    let paths = [];
    if (staged.images) {
      const transfer = await attachments.upload(staged);
      const result = await rpc('images.prepare', { flow: staged, ...transfer });
      if (!result?.paths)
        throw Error('이미지를 준비하지 못했습니다. 첨부 파일과 플러그인 버전을 확인하세요.');
      if (
        graph !== owner ||
        JSON.stringify(staged) !== JSON.stringify(F.parse(graph)) ||
        JSON.stringify(destination) !== JSON.stringify(routing.snapshot())
      )
        throw Error('작업 목표 또는 수신자가 바뀌었습니다. 지시문을 다시 열어 주세요.');
      paths = result.paths;
    }
    $('output').value = F.compile(staged, paths);
    attachments.renderImages(staged, true);
    $('imageNotice').hidden = !paths.length;
  } catch (e) {
    message(e.message);
    if (!graph.goal.trim()) $('goal').focus();
    return;
  } finally {
    reviewing = false;
  }
  busy = sent = false;
  tickets = [];
  $('check').hidden = true;
  $('delivery').textContent = '';
  const all = destination?.scope === 'workspace',
    list = destination?.targets || [];
  $('allowPush').checked = $('allowAll').checked = false;
  $('groupConsent').hidden = !all;
  $('consent').hidden = !staged.nodes.some((n) => n.type === 'Push');
  $('recipientInfo').replaceChildren(
    make(
      'b',
      '',
      list.length
        ? (all ? '프로젝트 전체 · ' + list.length + '개' : '특정 세션 1개') + '  /  ' + list[0].project
        : '수신 세션 미지정 · 복사만 가능'
    )
  );
  for (const s of list)
    $('recipientInfo').append(
      textPair([s.branch, routing.name(s), s.title].filter(Boolean).join(' · '), s.id)
    );
  $('confirm').replaceChildren(
    icon('send'),
    all ? '전체 ' + list.length + '개 세션에 전달' : '선택한 세션에 전달'
  );
  updateConfirmation();
  showDialog('sendDialog');
  if (copyOnly) $('output').focus();
}
$('deliver').onclick = () => preview(false);
$('preview').onclick = () => preview(true);
$('changeTarget').onclick = chooseTarget;
$('allowAll').onchange = $('allowPush').onchange = updateConfirmation;
$('sendDialog').oncancel = (e) => {
  if (busy) e.preventDefault();
};
$('copy').onclick = async () => {
  $('output').focus();
  $('output').select();
  try {
    if (document.execCommand('copy')) {
      $('delivery').textContent = '지시문을 복사했습니다.';
      return;
    }
    await navigator.clipboard.writeText($('output').value);
    $('delivery').textContent = '지시문을 복사했습니다.';
  } catch {
    $('delivery').textContent = '전체 지시문을 선택했습니다. Ctrl+C로 복사하세요.';
  }
};
function receiptText() {
  $('delivery').textContent = tickets.map((t) => t.name + ' · ' + t.note).join('\n');
}
$('confirm').onclick = async () => {
  if (!destination || busy || sent || $('confirm').disabled || !staged) return;
  busy = true;
  updateConfirmation();
  $('delivery').textContent = '수신 세션을 다시 확인하는 중…';
  const { scope, targets, workspace } = destination;
  try {
    const result = await rpc('deliver', {
      operation: uid(),
      flow: staged,
      preview: $('output').value,
      scope,
      workspace,
      recipients: targets.map(({ id, key }) => ({ id, key })),
      approved: true,
      allowPush: $('allowPush').checked,
      allowAll: $('allowAll').checked
    });
    if (result.error) {
      sent = !!result.stale;
      $('delivery').textContent = result.error;
      if (result.stale) routing.load();
      return;
    }
    sent = true;
    tickets = targets.map((s) => {
      const r = result.results.find((a) => a.id === s.id);
      return {
        name: routing.identity(s),
        id: r?.requestId,
        note: r?.accepted ? '전달 접수' : r?.error || '수신 여부 미확인'
      };
    });
    $('check').hidden = !tickets.some((t) => t.id);
    receiptText();
  } catch {
    sent = true;
    $('delivery').textContent = '수신 여부가 불확실합니다. 재전송 전에 대상 채팅을 확인하세요.';
  } finally {
    busy = false;
    updateConfirmation();
  }
};
$('check').onclick = async () => {
  const batch = tickets;
  $('check').disabled = true;
  try {
    await Promise.all(
      batch
        .filter((t) => t.id)
        .map(async (t) => {
          try {
            const r = await rpc('receipt', { id: t.id });
            const labels = {
              timed_out: '대기 또는 진행 중',
              refused: '수신 거절',
              fenced: '대화 교체됨',
              unproven: '응답 상태 불명',
              done:
                r.outcome === 'success'
                  ? '에이전트 응답 완료 · 채팅에서 결과 확인'
                  : '대화 턴 종료 · ' + (r.outcome || '결과 확인 필요')
            };
            t.note = r.error || labels[r.status] || '응답 상태 확인 필요';
          } catch {
            t.note = '상태 조회 실패';
          }
        })
    );
    if (batch === tickets) receiptText();
  } finally {
    $('check').disabled = false;
  }
};
function replace(text, first = false) {
  routing.cancelPick();
  clearGesture();
  if ($('saveDialog').open && !saving) $('saveDialog').close();
  if ($('sendDialog').open && !busy) $('sendDialog').close();
  if ($('libraryDialog').open) $('libraryDialog').close();
  let invalid = false;
  const view = first ? window.orca.document.getViewState?.() : null;
  assignmentKey = null;
  activeTree = '';
  trees = new Map();
  try {
    const raw = text.trim() ? JSON.parse(text) : F.preset(0);
    if (raw?.version === 2) {
      if (!Array.isArray(raw.trees)) throw Error();
      for (const row of raw.trees) {
        if (!F.validTreeKey(row.key, row.workspace) || trees.has(row.key) || typeof row.name !== 'string')
          throw Error();
        trees.set(row.key, {
          key: row.key,
          workspace: row.workspace,
          name: row.name.slice(0, 300),
          flow: F.parse(row.flow)
        });
      }
      graph = F.parse(raw.base);
    } else graph = F.parse(raw);
    attachments.reset({ version: 2, base: graph, trees: [...trees.values()] }, raw.imageData);
    documentVersion = raw.version;
    assignmentKey = F.registration(raw, view?.assignmentKey);
  } catch {
    invalid = true;
    attachments.reset(F.preset(4));
    trees.clear();
    graph = F.preset(4);
  }
  base = F.clone(graph);
  locked = invalid || doc.readOnly;
  for (const id of [
    'goal',
    'label',
    'prompt',
    'done',
    'vcs',
    'reset',
    'starter',
    'rebuild',
    'ordered',
    'adaptive'
  ])
    $(id).disabled = locked;
  for (const tile of $('palette').children) if (tile.tagName === 'BUTTON') tile.disabled = locked;
  for (const id of ['export', 'templates', 'deliver', 'preview']) $(id).disabled = invalid;
  undo = [];
  redo = [];
  link = null;
  typing = '';
  routing.resetPositions(view?.boxes);
  const valid = new Set([...graph.nodes.map((n) => n.id), ...Object.keys(routing.boxes).map(routeKey)]);
  selected = Array.isArray(view?.selected)
    ? new Set(view.selected.filter((id) => valid.has(id)))
    : single(valid.has(view?.selected) ? view.selected : graph.nodes[0]?.id);
  if (
    view?.automatic === false &&
    [view.viewport?.x, view.viewport?.y, view.viewport?.z].every(Number.isFinite) &&
    view.viewport.z >= 0.04 &&
    view.viewport.z <= 2.5
  ) {
    automatic = false;
    viewport = { ...view.viewport };
    transform();
  } else fit();
  render();
  routing.restore(assignmentKey);
  if (invalid) {
    $('health').textContent = '문서 형식 오류 · 원본을 유지합니다. 텍스트 편집기로 확인하세요.';
    $('empty').hidden = true;
  }
}
async function boot() {
  buildPalette();
  doc = await window.orca.document.session({ debounceMs: 120 });
  replace(doc.value, true);
  doc.onReplace((text) => replace(text));
  new ResizeObserver(() => {
    if (automatic) fit();
  }).observe(canvas);
}
boot().catch(() => {
  $('health').textContent = 'Orca 문서에 연결하지 못했습니다. 탭을 다시 열어 주세요.';
});
