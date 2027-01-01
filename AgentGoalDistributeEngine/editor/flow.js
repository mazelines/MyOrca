// Same deterministic model and compiler in the isolated editor and Node worker.
const GoalFlow = (() => {
  'use strict';
  const catalog = {
    'Pre-Develop': {
      icon: 'bolt',
      tone: 'amber',
      label: '프로토타입 개발',
      prompt:
        '핵심 가설을 검증할 최소한의 동작을 빠르게 구현한다. 이 단계에서는 코드 리뷰와 부가적인 개선을 생략한다.',
      done: '핵심 시나리오를 직접 시연할 수 있고 미구현 범위가 명확하다.'
    },
    'Pro-Develop': {
      icon: 'code',
      tone: 'mint',
      label: '프로덕션 개발',
      prompt:
        '기존 구조와 코딩 규칙을 따라 운영 수준으로 구현한다. 경계 조건, 오류 처리, 보안, 호환성과 유지보수성을 반영한다.',
      done: '요구 동작과 실패 처리를 구현하고 변경 범위와 실행 방법을 설명할 수 있다.'
    },
    Testing: {
      icon: 'flask',
      tone: 'blue',
      label: '기능 테스트',
      prompt:
        '정상 사용 흐름, 경계 조건과 실패 사례를 검증한다. 필요한 테스트를 추가하고 실행 결과와 재현 절차를 기록한다.',
      done: '통과·실패·미실행 항목을 구분하고 실패 원인이나 재현 방법을 제시한다.'
    },
    'Code-Review': {
      icon: 'review',
      tone: 'violet',
      label: '코드 리뷰',
      prompt:
        '변경 사항을 읽기 전용으로 검토한다. 결함, 보안 위험, 회귀 가능성, 테스트 누락을 우선순위별로 정리한다.',
      done: '파일과 위치, 영향, 수정 제안을 근거와 함께 정리한다. 발견 사항이 없으면 잔여 위험을 밝힌다.'
    },
    Improvement: {
      icon: 'rise',
      tone: 'teal',
      label: '기능 고도화',
      prompt:
        '앞선 결과에서 가장 영향이 큰 문제와 병목을 골라 목표 범위 안에서 개선한다. 실패했던 항목을 재검증한다.',
      done: '개선 전후의 차이를 테스트나 관찰 결과로 확인하고 남은 한계를 정리한다.'
    },
    Polishing: {
      icon: 'spark',
      tone: 'pink',
      label: '리팩터링',
      prompt:
        '외부 동작을 유지하며 중복, 복잡한 분기와 불명확한 이름을 정리한다. 불필요한 구조 변경은 피한다.',
      done: '변경 범위를 설명하고 기존 동작이 유지됨을 회귀 테스트로 확인한다.'
    },
    Push: {
      icon: 'push',
      tone: 'orange',
      label: 'Git 푸시 · SVN 커밋',
      prompt:
        '변경 내역과 검증 결과를 점검한다. 작업과 무관한 파일, 사용자 변경 사항, 비밀 정보는 포함하지 않는다.',
      done: '대상 경로와 브랜치, 커밋 해시 또는 SVN 리비전을 확인해 보고한다.'
    },
    Release: {
      icon: 'box',
      tone: 'gold',
      label: '릴리스 빌드',
      prompt:
        '프로젝트의 릴리스 설정과 빌드 절차를 확인하고 지정한 대상의 배포용 산출물을 빌드한다. 외부 배포나 게시는 제외한다.',
      done: '빌드 결과, 버전, 산출물 경로와 검증 결과를 명시한다.'
    }
  };
  const MAX = 40,
    LIMIT = 12000;
  // Leave room for the workflow in the 4 MiB project file. History and session
  // trees only carry references to the document's shared image table.
  const MAX_IMAGES = 8,
    IMAGE_BUDGET = 3584 * 1024;
  const imageTag = (number) => '[Image #' + number + ']';
  function imageRefs(goal, images) {
    requireThat(Array.isArray(images) && images.length <= MAX_IMAGES, '목표별 이미지 수를 확인하세요.');
    const seen = new Set();
    return images.map((item) => {
      const { id, number } = item || {};
      requireThat(
        typeof id === 'string' &&
          /^[a-f0-9]{32}$/.test(id) &&
          Number.isInteger(number) &&
          number > 0 &&
          number <= 9999 &&
          !seen.has(number) &&
          goal.includes(imageTag(number)),
        '목표의 이미지 번호와 첨부 내용을 확인하세요.'
      );
      seen.add(number);
      return { id, number };
    });
  }
  function imageType(url) {
    const match = typeof url === 'string' && /^data:image\/(png|jpeg|webp);base64,/.exec(url);
    requireThat(match && url.length <= IMAGE_BUDGET, '이미지 형식과 크기를 확인하세요.');
    const encoded = url.slice(match[0].length);
    requireThat(
      encoded.length % 4 === 0 &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(encoded) &&
        encoded.startsWith({ png: 'iVBORw0KGgo', jpeg: '/9j/', webp: 'UklGR' }[match[1]]),
      '이미지 데이터를 확인하세요.'
    );
    return match[1];
  }
  function collectImages(data, assets, validate = true) {
    const flows = data.version === 2 ? [data.base, ...data.trees.map((t) => t.flow)] : [data];
    const result = {};
    let size = 0;
    for (const flow of flows) {
      for (const { id } of flow.images || []) {
        if (Object.hasOwn(result, id)) continue;
        const url = assets?.[id];
        requireThat(typeof url === 'string', '목표에 첨부한 이미지를 찾을 수 없습니다.');
        size += url.length;
        requireThat(size <= IMAGE_BUDGET, '문서의 이미지 용량을 초과했습니다. 이미지를 줄여 주세요.');
        if (validate) imageType(url);
        result[id] = url;
      }
    }
    return size ? { ...data, imageData: result } : data;
  }
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(id);
  const validWorkspace = (key) => typeof key === 'string' && /^[a-f0-9]{24}$/.test(key);
  const validTreeKey = (key, workspace) =>
    validWorkspace(workspace) &&
    typeof key === 'string' &&
    (key === 'workspace:' + workspace || /^one:[a-f0-9]{24}$/.test(key));
  const MAX_PROJECTS = 100;
  // Only opaque project keys may cross the document boundary. An explicit empty list
  // means the user unpinned the projects even if some session trees still exist.
  function registration(raw, oldView) {
    const explicit = raw.version === 2 && Object.hasOwn(raw, 'pins');
    const legacy = !explicit && raw.version === 2 ? [...new Set(raw.trees.map((row) => row.workspace))] : [];
    const fallback = Array.isArray(oldView?.pins) ? oldView.pins.filter(validWorkspace) : [];
    // Old files can have more historical trees than slots in the project list.
    const keys = explicit ? raw.pins : (legacy.length ? legacy : fallback).slice(0, MAX_PROJECTS);
    requireThat(
      Array.isArray(keys) && keys.length <= MAX_PROJECTS && keys.every(validWorkspace),
      '프로젝트 등록 목록을 확인하세요.'
    );
    const pins = [...new Set(keys)];
    const active = explicit ? raw.workspace : oldView?.workspace;
    return { pins, workspace: pins.includes(active) ? active : pins[0] || '' };
  }
  function projectDocument(base, trees, workspace) {
    requireThat(validWorkspace(workspace), '프로젝트를 확인하세요.');
    return { version: 2, base, trees, pins: [workspace], workspace };
  }
  function requireThat(ok, message) {
    if (!ok) throw new Error(message);
  }
  function field(s, length) {
    requireThat(
      typeof s === 'string' &&
        s.length <= length &&
        !/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s),
      '텍스트 형식이나 길이를 확인하세요.'
    );
    return s.replace(/\r\n?/g, '\n');
  }
  function node(type, id, x, y) {
    const t = catalog[type];
    return {
      id,
      type,
      x,
      y,
      label: t.label,
      prompt: t.prompt,
      done: t.done,
      ...(type === 'Push' ? { vcs: 'auto' } : {})
    };
  }
  // Project only known fields. A file may never supply a recipient, approval or command.
  function parse(data) {
    const d = typeof data === 'string' ? JSON.parse(data) : data;
    requireThat(
      d?.version === 1 &&
        ['ordered', 'adaptive'].includes(d.mode) &&
        Array.isArray(d.nodes) &&
        d.nodes.length <= MAX &&
        Array.isArray(d.edges) &&
        d.edges.length <= 120,
      '지원하지 않는 Goal 문서입니다.'
    );
    const ids = new Set(),
      links = new Set();
    const nodes = d.nodes.map((n) => {
      requireThat(
        n && validId(n.id) && !ids.has(n.id) && typeof n.type === 'string' && Object.hasOwn(catalog, n.type),
        '알 수 없는 노드 또는 중복 ID가 있습니다.'
      );
      ids.add(n.id);
      requireThat(
        [n.x, n.y].every((c) => Number.isFinite(c) && Math.abs(c) <= 50000),
        '노드 좌표를 확인하세요.'
      );
      const item = {
        id: n.id,
        type: n.type,
        x: n.x,
        y: n.y,
        label: field(n.label, 60),
        prompt: field(n.prompt, 1200),
        done: field(n.done, 500)
      };
      if (n.type === 'Push') {
        requireThat(['auto', 'git', 'svn'].includes(n.vcs), '저장소 유형을 확인하세요.');
        item.vcs = n.vcs;
      }
      return item;
    });
    const edges = d.edges.map((e) => {
      requireThat(
        Array.isArray(e) &&
          e.length === 2 &&
          e.every((i) => ids.has(i)) &&
          e[0] !== e[1] &&
          !links.has(e.join('>')),
        '잘못된 연결 또는 중복 연결이 있습니다.'
      );
      links.add(e.join('>'));
      return [...e];
    });
    const goal = field(d.goal, 2000);
    const images = d.images === undefined ? [] : imageRefs(goal, d.images);
    return { version: 1, goal, mode: d.mode, nodes, edges, ...(images.length ? { images } : {}) };
  }
  function copyNodes(graph, selected) {
    const nodes = graph.nodes.filter((n) => selected.has(n.id));
    const edges = graph.edges.filter(([from, to]) => selected.has(from) && selected.has(to));
    return nodeFragment({ version: 1, nodes, edges });
  }
  function nodeFragment(value) {
    requireThat(value?.version === 1 && value.nodes?.length, '먼저 복사할 목표 노드를 선택하세요.');
    const { nodes, edges } = parse({
      version: 1,
      mode: 'ordered',
      goal: '',
      nodes: value.nodes,
      edges: value.edges
    });
    requireThat(
      plan({ nodes, edges }).order.length === nodes.length,
      '순환 연결이 있는 노드는 붙여넣을 수 없습니다.'
    );
    return { version: 1, nodes, edges };
  }
  function pasteNodes(graph, fragment, offset, newId) {
    const { nodes, edges } = nodeFragment(fragment);
    requireThat(
      graph.nodes.length + nodes.length <= MAX,
      '붙여넣으면 트리 하나의 최대 노드 수 40개를 넘습니다.'
    );
    requireThat(graph.edges.length + edges.length <= 120, '붙여넣으면 최대 연결 수 120개를 넘습니다.');
    const ids = new Map(nodes.map((n) => [n.id, newId()]));
    const added = nodes.map((n) => ({ ...n, id: ids.get(n.id), x: n.x + offset.x, y: n.y + offset.y }));
    const next = parse({
      ...graph,
      nodes: [...graph.nodes, ...added],
      edges: [...graph.edges, ...edges.map(([a, b]) => [ids.get(a), ids.get(b)])]
    });
    return { graph: next, selected: new Set(ids.values()) };
  }
  function plan(d) {
    const next = new Map(),
      prev = new Map(),
      levels = new Map();
    for (const { id } of d.nodes) {
      next.set(id, []);
      prev.set(id, []);
    }
    for (const [a, b] of d.edges) {
      next.get(a).push(b);
      prev.get(b).push(a);
    }
    const order = [],
      columns = [];
    while (order.length < d.nodes.length) {
      const group = d.nodes.filter((n) => !levels.has(n.id) && prev.get(n.id).every((p) => levels.has(p)));
      if (!group.length) return { error: '순환 연결을 해제하세요.', order, columns, prev, next };
      group.forEach((n) => levels.set(n.id, columns.length));
      columns.push(group);
      order.push(...group);
    }
    const reached = new Set();
    function visit(id) {
      if (reached.has(id)) return;
      reached.add(id);
      for (const link of [...next.get(id), ...prev.get(id)]) visit(link);
    }
    if (order.length) visit(order[0].id);
    const error = !order.length
      ? '노드를 추가해 주세요.'
      : reached.size !== order.length
        ? '떨어진 노드를 연결하거나 삭제하세요.'
        : order.some((n) => ![n.label, n.prompt, n.done].every((s) => s.trim()))
          ? '노드의 이름, 지시문과 완료 기준을 채우세요.'
          : '';
    return { error, order, columns, prev, next };
  }
  function withEdges(d, edges) {
    const graph = parse({ ...d, edges });
    const p = plan(graph);
    requireThat(p.order.length === graph.nodes.length, '순환 연결은 만들 수 없습니다.');
    return graph;
  }
  function connect(d, a, b) {
    return withEdges(d, [...d.edges, [a, b]]);
  }
  function moveInputs(d, from, to) {
    requireThat(
      d.edges.some(([, b]) => b === from),
      '옮길 입력 연결이 없습니다.'
    );
    requireThat(
      !d.edges.some(([a, b]) => b === from && a === to),
      '같은 노드로 돌아가는 연결은 만들 수 없습니다.'
    );
    return withEdges(
      d,
      d.edges.map(([a, b]) => [a, b === from ? to : b])
    );
  }
  function arrange(d) {
    const { columns, order } = plan(d);
    requireThat(order.length === d.nodes.length, '순환 연결을 먼저 해제하세요.');
    // Wrap a linear sequence into alternating rows. A branched flow keeps
    // one column per dependency level so a fan-out and join remain visible.
    if (order.length > 3 && columns.every((group) => group.length === 1)) {
      const width = order.length === 4 ? 2 : Math.max(3, Math.ceil(Math.sqrt(order.length * 0.95)));
      order.forEach((n, i) => {
        const row = Math.floor(i / width);
        n.x = 284 * (row % 2 === 0 ? i % width : width - 1 - (i % width));
        n.y = row * 180;
      });
      return d;
    }
    const count = Math.max(1, ...columns.map((c) => c.length));
    columns.forEach((col, i) =>
      col.forEach((n, j) => {
        n.x = i * 284;
        n.y = (j + (count - col.length) / 2) * 180;
      })
    );
    return d;
  }
  const presets = [
    [
      '기능 개발',
      ['Pro-Develop', 'Testing', 'Code-Review', 'Improvement'],
      [
        [0, 1],
        [0, 2],
        [1, 3],
        [2, 3]
      ]
    ],
    ['빠른 프로토타입', ['Pre-Develop', 'Testing']],
    ['리팩터링', ['Code-Review', 'Polishing', 'Testing']],
    ['릴리스 준비', ['Pro-Develop', 'Testing', 'Code-Review', 'Release', 'Push']],
    ['빈 캔버스', []]
  ];
  function preset(i) {
    const [, types, links] = presets[i];
    const nodes = types.map((type, k) => node(type, 'n' + k, 0, 0));
    const edges = (links || nodes.slice(1).map((_, k) => [k, k + 1])).map((pair) =>
      pair.map((k) => nodes[k].id)
    );
    return arrange({ version: 1, goal: '', mode: 'ordered', nodes, edges });
  }
  function compile(input, paths = []) {
    const d = parse(input),
      p = plan(d);
    requireThat(!p.error, p.error);
    requireThat(d.goal.trim(), '이번 작업의 목표를 입력하세요.');
    requireThat(
      paths.length === (d.images?.length || 0) &&
        paths.every((path) => typeof path === 'string' && path.length),
      '첨부 이미지를 준비하지 못했습니다. 지시문을 다시 확인하세요.'
    );
    const numbers = new Map(p.order.map((n, i) => [n.id, i + 1]));
    const lines = [
      '[Agent Goal Designer] 다음 내용을 이 세션의 목표(Goal)로 설정하고 수행해 주세요.',
      '목표 관리 기능을 지원하면 기존 목표부터 확인하고 이 계획을 포함해 등록하세요. 다른 미완료 목표와 충돌하면 덮어쓰지 말고 먼저 사용자에게 확인하세요. 기능이 없으면 이 지시문을 작업 기준으로 사용하세요.',
      '목표 등록 여부를 알리고, 단계별 완료 기준에 맞춰 실제 작업을 진행하세요.',
      '',
      '## 목표',
      d.goal.trim(),
      ...(d.images
        ? [
            '',
            '다음 로컬 이미지 파일을 열어 작업 목표와 함께 확인하세요.',
            ...d.images.map(({ number }, i) => imageTag(number) + ' ' + paths[i])
          ]
        : []),
      '',
      '## 진행 방식',
      d.mode === 'ordered'
        ? '번호 순서대로 작업하세요. 선행 단계의 결과를 다음 단계에 반영하세요.'
        : '목표 달성을 우선하세요. 선행 조건을 만족한 단계 중 순서는 자율적으로 결정하되, 각 단계의 완료 기준을 모두 충족하세요.',
      '각 단계의 결과와 검증 근거를 기록하세요. 막힌 부분은 설명하고, 필수 검증 실패가 해소되기 전에는 푸시·커밋·릴리스를 보류하세요.'
    ];
    for (const n of p.order) {
      const deps = p.prev
        .get(n.id)
        .map((id) => numbers.get(id))
        .sort((a, b) => a - b);
      lines.push(
        '',
        numbers.get(n.id) + '. ' + n.type + ' — ' + n.label.trim(),
        '선행 단계: ' + (deps.join(', ') || '없음'),
        n.prompt.trim()
      );
      if (n.type === 'Push') {
        const op = { git: 'Git 커밋 및 푸시', svn: 'SVN 커밋', auto: 'Git이면 커밋 및 푸시, SVN이면 커밋' }[
          n.vcs
        ];
        lines.push(
          op +
            '을 수행하세요. 대상이 불명확하거나 추가 승인이 필요하면 사용자에게 먼저 확인하세요. 강제 푸시는 금지합니다.'
        );
      }
      if (n.type === 'Release') lines.push('릴리스 빌드만 수행하며 게시하거나 배포하지 마세요.');
      lines.push('완료 기준: ' + n.done.trim());
    }
    lines.push(
      '',
      '완료 시 목표 달성 여부, 단계별 결과, 변경 파일·산출물 및 남은 문제를 이 세션에 보고하세요.'
    );
    const text = lines.join('\n');
    requireThat(text.length <= LIMIT, '지시문이 너무 깁니다. 12,000자 이내로 줄여 주세요.');
    return text;
  }
  return {
    catalog,
    MAX,
    MAX_PROJECTS,
    MAX_IMAGES,
    IMAGE_BUDGET,
    imageTag,
    imageType,
    collectImages,
    validWorkspace,
    validTreeKey,
    registration,
    projectDocument,
    copyNodes,
    nodeFragment,
    pasteNodes,
    clone,
    parse,
    node,
    connect,
    moveInputs,
    plan,
    arrange,
    preset,
    presets,
    compile
  };
})();
if (typeof module !== 'undefined') module.exports = GoalFlow;
