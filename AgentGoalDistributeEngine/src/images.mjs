import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Flow from '../editor/flow.js';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const expired = '첨부 이미지가 변경되었거나 만료되었습니다. 지시문을 다시 확인하세요.';

async function verify({ path, hash, size }) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size !== size || digest(await readFile(path)) !== hash) throw Error(expired);
  return path;
}

// Large data never travels in a normal panel request or on the CLI command line.
// Each editor can have one bounded, short-lived transfer. A worker restart
// invalidates incomplete uploads instead of silently saving without images.
export function imageBridge(parent = tmpdir()) {
  const uploads = new Map(),
    previews = new Map();
  let directory;
  function chunk({ token, offset, part }, panel) {
    if (
      !panel ||
      typeof token !== 'string' ||
      !/^[a-f0-9]{32}$/.test(token) ||
      typeof part !== 'string' ||
      !part.length ||
      part.length > 128 * 1024
    )
      throw Error('이미지 전송 형식을 확인하세요.');
    if (offset === 0) {
      if (!uploads.has(panel) && uploads.size >= 8)
        throw Error('다른 이미지 전송을 마친 후 다시 시도하세요.');
      clearTimeout(uploads.get(panel)?.timer);
      const timer = setTimeout(() => uploads.delete(panel), 60000);
      timer.unref();
      uploads.set(panel, { token, text: '', timer });
    }
    const item = uploads.get(panel);
    if (
      item?.token !== token ||
      offset !== item.text.length ||
      offset + part.length > Flow.IMAGE_BUDGET + 65536
    )
      throw Error('이미지 전송을 다시 시도하세요.');
    item.text += part;
    return { received: item.text.length };
  }
  function take(token, panel) {
    const item = uploads.get(panel);
    if (!item || item.token !== token) throw Error('이미지를 다시 첨부하거나 탭을 다시 열어 주세요.');
    clearTimeout(item.timer);
    uploads.delete(panel);
    return JSON.parse(item.text);
  }
  async function prepare(input, panel) {
    const flow = Flow.parse(input.flow);
    const { imageData } = Flow.collectImages(flow, take(input.upload, panel));
    if (!flow.images) throw Error('이미지를 확인하세요.');
    // agent send accepts text only. Materialize only the explicitly previewed
    // images, never a path or filename from an .agoal file.
    directory ??= mkdtemp(join(parent, 'orca-goal-'));
    const root = await directory;
    const files = [];
    for (const { id } of flow.images) {
      const url = imageData[id];
      const type = Flow.imageType(url);
      const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
      if (bytes.length < 16 || (type === 'webp' && bytes.toString('ascii', 8, 12) !== 'WEBP'))
        throw Error('이미지 파일을 확인하세요.');
      const hash = digest(bytes);
      const file = { hash, path: join(root, hash + '.' + type), size: bytes.length };
      try {
        await writeFile(file.path, bytes, { flag: 'wx', mode: 0o600 });
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        await verify(file);
      }
      files.push(file);
    }
    if (previews.size >= 100) previews.delete(previews.keys().next().value);
    previews.set(panel, { refs: JSON.stringify(flow.images), files });
    return { paths: files.map((f) => f.path) };
  }
  async function paths(flow, panel) {
    if (!flow.images) return [];
    const preview = previews.get(panel);
    if (preview?.refs !== JSON.stringify(flow.images)) throw Error(expired);
    return Promise.all(preview.files.map(verify));
  }
  function dispose() {
    for (const upload of uploads.values()) clearTimeout(upload.timer);
    uploads.clear();
    previews.clear();
  }
  return { chunk, take, prepare, paths, dispose };
}
