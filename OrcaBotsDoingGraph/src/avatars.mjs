import {createHash} from 'node:crypto';
import {readdir, readFile, lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const execute = promisify(execFile);
const cache = new Map();

// Resize changed uploads together using the Windows image decoder. Paths are
// data in an environment variable, never interpolated into PowerShell source.
const resize = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
foreach ($file in (ConvertFrom-Json -InputObject $env:DOING_GRAPH_FILES)) {
  $src = $dst = $g = $stream = $null
  try {
    $src = [Drawing.Image]::FromFile($file)
    $dst = [Drawing.Bitmap]::new(96,96)
    $g = [Drawing.Graphics]::FromImage($dst)
    $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($src,0,0,96,96)
    $stream = [IO.MemoryStream]::new()
    $dst.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
    [Convert]::ToBase64String($stream.ToArray())
  } catch { '-' }
  finally { foreach ($o in @($g,$dst,$src,$stream)) { if ($o) { $o.Dispose() } } }
}`;

async function thumbnails(paths) {
  const ps = join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const {stdout} = await execute(ps,['-NoProfile','-NonInteractive','-Command',resize],{
    windowsHide:true, timeout:8000, maxBuffer:paths.length*65536,
    env:{...process.env,DOING_GRAPH_FILES:JSON.stringify(paths)}
  });
  const rows = stdout.trim().split(/\r?\n/);
  return rows.length===paths.length ? rows : [];
}

export async function refreshAvatars(ids, root=join(homedir(),'.orca','bots'), convert=thumbnails, now=Date.now()) {
  const changes=[], seen=new Set();
  const dirs=await readdir(root,{withFileTypes:true});
  await Promise.all(dirs.filter(d=>d.isDirectory()).map(async dir=>{
    try {
      const base=join(root,dir.name);
      const meta=join(base,'bot.json');
      if(!(await lstat(meta)).isFile()) return;
      const {id,avatar}=JSON.parse(await readFile(meta,'utf8'));
      if(!ids.has(id)||!avatar?.startsWith('upload:')) return;
      const path=join(base,'avatar.png');
      const stat=await lstat(path);
      if(!stat.isFile()||stat.size>16*1024*1024) return;
      const version=createHash('sha256').update(avatar+'-'+stat.mtimeMs+'-'+stat.size).digest('hex');
      seen.add(id);
      const old=cache.get(id);
      if(old?.version!==version || old.retryAt<=now) changes.push({id,path,version});
    } catch { /* Deleted, inaccessible or unconfigured bot. */ }
  }));
  for(const id of cache.keys()) if(!seen.has(id)) cache.delete(id);
  for(let offset=0;offset<changes.length;offset+=24) {
    const batch=changes.slice(offset,offset+24);
    let rows;
    try { rows=await convert(batch.map(c=>c.path)); }
    catch { rows=[]; }
    batch.forEach(({id,version},i)=>{
      if(rows[i]?.startsWith('iVBOR')) cache.set(id,{version,url:'data:image/png;base64,'+rows[i]});
      else cache.set(id,{version,retryAt:now+5*60_000});
    });
  }
  return Object.fromEntries([...cache].filter(([,entry])=>entry.url).map(([id,entry])=>[id,entry.version]));
}

export function getAvatar(input) {
  const entry=cache.get(input?.botId);
  return {url:entry?.url && entry.version===input?.version ? entry.url : null};
}
