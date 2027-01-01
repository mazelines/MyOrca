'use strict';

const attachments = (() => {
  const goal = $('goal'),
    picker = $('imagePicker'),
    area = $('objective');
  let assets = {},
    importing = null;

  function reset(data, source = {}) {
    if ($('imageViewer').open) $('imageViewer').close();
    assets = F.collectImages(data, source).imageData || {};
  }
  function documentWithImages(data) {
    const result = F.collectImages(data, assets, false);
    // Removed images can be referenced by undo/redo, but must not travel in the file.
    const retained = new Set(Object.keys(result.imageData || {}));
    for (const entry of [...undo, ...redo])
      for (const image of entry.graph?.images || []) retained.add(image.id);
    for (const id of Object.keys(assets)) if (!retained.has(id)) delete assets[id];
    return result;
  }
  async function upload(data) {
    const { imageData } = F.collectImages(data, assets, false);
    if (!imageData) return {};
    const text = JSON.stringify(imageData),
      token = uid();
    for (let offset = 0; offset < text.length;) {
      const part = text.slice(offset, offset + 128 * 1024);
      const reply = await rpc('images.chunk', { token, offset, part });
      if (reply?.received !== offset + part.length)
        throw Error('이미지 전송을 완료하지 못했습니다. 플러그인 버전과 연결을 확인하세요.');
      offset = reply.received;
    }
    return { upload: token };
  }
  function renderImages(flow = graph, preview = false) {
    const strip = $(preview ? 'previewImages' : 'goalImages');
    strip.replaceChildren();
    strip.hidden = !flow.images?.length;
    if (!preview) $('attachImage').disabled = locked || !!importing || flow.images?.length >= F.MAX_IMAGES;
    for (const { number, id } of flow.images || []) {
      const chip = make('div', 'imageChip'),
        view = make('button'),
        image = make('img');
      const name = 'Image #' + number;
      image.alt = '';
      image.src = assets[id];
      view.title = name + ' 확대';
      view.append(image, name);
      view.onclick = () => {
        $('imageTitle').textContent = name;
        $('fullImage').alt = name;
        $('fullImage').src = image.src;
        $('imageViewer').showModal();
      };
      chip.append(view);
      if (!preview && !locked) {
        const close = make('button', 'square');
        close.title = name + ' 삭제';
        close.setAttribute('aria-label', close.title);
        close.append(icon('x'));
        close.onclick = () => remove(number);
        chip.append(close);
      }
      strip.append(chip);
    }
  }
  $('imageViewer').onclose = () => $('fullImage').removeAttribute('src');
  function sync() {
    if (!graph.images) return;
    const keep = graph.images.filter((item) => graph.goal.includes(F.imageTag(item.number)));
    if (keep.length === graph.images.length) return;
    if (keep.length) graph.images = keep;
    else delete graph.images;
    renderImages();
  }
  function remove(number) {
    if (locked) return;
    const tag = F.imageTag(number),
      index = graph.goal.indexOf(tag);
    if (index < 0) return;
    record();
    graph.goal = graph.goal.replaceAll(tag + ' ', '').replaceAll(tag, '');
    goal.value = graph.goal;
    sync();
    write();
    goal.focus();
    goal.setSelectionRange(index, index);
  }
  goal.addEventListener('keydown', (event) => {
    if (locked || event.isComposing) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
      const back = key === 'z' && !event.shiftKey;
      if (graph.images || (back ? undo : redo).at(-1)?.graph?.images) {
        event.preventDefault();
        $(back ? 'undo' : 'redo').click();
      }
      return;
    }
    if (goal.selectionStart !== goal.selectionEnd || !['backspace', 'delete'].includes(key)) return;
    const point = goal.selectionStart;
    for (const { number } of graph.images || []) {
      const tag = F.imageTag(number);
      const match =
        key === 'backspace' ? graph.goal.slice(0, point).endsWith(tag) : graph.goal.startsWith(tag, point);
      if (match) {
        event.preventDefault();
        remove(number);
        return;
      }
    }
  });

  const readUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error('이미지 파일을 읽지 못했습니다.'));
      reader.readAsDataURL(file);
    });
  async function encode(file, available) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      throw Error('PNG, JPG, WebP 이미지를 사용하세요.');
    if (!file.size || file.size > 32 * 1024 * 1024) throw Error('32MB 이하의 이미지를 사용하세요.');
    const bitmap = await createImageBitmap(file).catch(() => {
      throw Error('이미지를 열 수 없습니다.');
    });
    try {
      if ((file.size * 4) / 3 + 32 < available && file.size <= 1024 * 1024) {
        const url = await readUrl(file);
        F.imageType(url);
        return url;
      }
      // Keep screenshots legible without exceeding the .agoal staging limit.
      const canvas = document.createElement('canvas');
      for (const edge of [3200, 2200, 1500, 1024]) {
        const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const url = canvas.toDataURL('image/webp', 0.92);
        if (url.length <= available) {
          F.imageType(url);
          return url;
        }
      }
      throw Error('문서의 이미지 용량을 초과했습니다. 이미지를 줄여 주세요.');
    } finally {
      bitmap.close();
    }
  }
  async function insert(files) {
    const target = graph,
      start = goal.selectionStart,
      end = goal.selectionEnd,
      old = goal.value;
    const refs = [...(target.images || [])];
    if (refs.length + files.length > F.MAX_IMAGES)
      throw Error('작업 목표에 이미지를 최대 8장 첨부할 수 있습니다.');
    const live = F.collectImages(currentDocument(), assets, false).imageData || {};
    let available = F.IMAGE_BUDGET - Object.values(live).reduce((sum, url) => sum + url.length, 0);
    const additions = {},
      tags = [];
    let number = Math.max(0, ...refs.map((item) => item.number));
    for (const file of files) {
      const url = await encode(file, available);
      if (target !== graph || locked || goal.value !== old)
        throw Error('작업 목표가 바뀌었습니다. 다시 붙여넣어 주세요.');
      const id = Object.keys(live).find((key) => live[key] === url) || uid();
      if (!live[id]) {
        additions[id] = live[id] = url;
        available -= url.length;
      }
      do {
        number++;
      } while (old.includes(F.imageTag(number)));
      tags.push(F.imageTag(number));
      refs.push({ id, number });
    }
    const left = old.slice(0, start),
      right = old.slice(end);
    const text = (/\S$/.test(left) ? ' ' : '') + tags.join(' ') + (/^\s/.test(right) ? '' : ' ');
    if (left.length + text.length + right.length > goal.maxLength || number > 9999)
      throw Error('이미지 번호가 들어가도록 작업 목표를 줄여 주세요.');
    record();
    Object.assign(assets, additions);
    goal.setRangeText(text, start, end, 'end');
    graph.goal = goal.value;
    graph.images = refs.filter((ref) => graph.goal.includes(F.imageTag(ref.number)));
    write();
    goal.focus();
  }
  function add(files) {
    if (locked || !files.length) return;
    if (importing) return message('앞선 이미지 처리가 끝나면 다시 붙여넣어 주세요.');
    $('imageProgress').hidden = false;
    $('attachImage').disabled = true;
    importing = insert(files)
      .catch((e) => message(e.message))
      .finally(() => {
        importing = null;
        $('imageProgress').hidden = true;
        renderImages();
      });
  }
  goal.addEventListener('paste', (event) => {
    const data = event.clipboardData;
    if (!data || locked) return;
    const items = [...data.items]
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter(Boolean);
    const files = items.length ? items : [...data.files];
    if (!files.length) return; // Let ordinary text and IME editing pass through.
    event.preventDefault();
    add(files);
  });
  area.addEventListener('dragover', (event) => {
    if (locked || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    area.classList.add('dragImage');
  });
  area.addEventListener('dragleave', (event) => {
    if (!area.contains(event.relatedTarget)) area.classList.remove('dragImage');
  });
  area.addEventListener('drop', (event) => {
    area.classList.remove('dragImage');
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    add([...event.dataTransfer.files]);
  });
  $('attachImage').onclick = () => picker.click();
  picker.onchange = () => {
    add([...picker.files]);
    picker.value = '';
  };
  window.orca.on?.('editor.flush', async () => {
    if (importing) {
      await importing;
      await doc.flush();
    }
  });
  return {
    reset,
    documentWithImages,
    upload,
    renderImages,
    sync,
    get loading() {
      return !!importing;
    }
  };
})();
