#!/usr/bin/env node
/**
 * 发布 Release 到 GitHub / Gitee（上传 dist 下的 exe 与 zip）
 *
 * 用法：
 *   GH_TOKEN=xxx GITEE_TOKEN=yyy node scripts/publish-release.js
 *   node scripts/publish-release.js --only github
 *   node scripts/publish-release.js --body "自定义发布说明"
 *
 * 说明：
 * - GitHub token 需要 repo 权限；Gitee token 为「私人令牌」(projects 权限)。
 * - 若同名 tag 的 Release 已存在，会复用并跳过已上传的同名资产。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const pkg = require(path.join(ROOT, 'package.json'));
const VERSION = pkg.version;
const TAG = `v${VERSION}`;

const GITHUB_OWNER = 'Moniao08';
const GITEE_OWNER = 'zhang-yj08';
const REPO = 'pi-client';

const DIST = path.join(ROOT, 'dist');
const ASSETS = [
  path.join(DIST, 'pi-client.exe'),
  path.join(DIST, `pi-client-${VERSION}-win.zip`)
];

const args = process.argv.slice(2);
function getArg(flag) {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}
const ONLY = getArg('--only');
const REPLACE = args.includes('--replace');

function defaultNotes() {
  const changelog = path.join(ROOT, 'CHANGELOG.md');
  if (!fs.existsSync(changelog)) return '';
  const text = fs.readFileSync(changelog, 'utf8');
  const secs = text.split(/^## /m);
  const hit = secs.find((s) => s.startsWith(`v${VERSION}`));
  if (!hit) return '';
  return hit.split('\n').slice(1).join('\n').trim();
}

const RELEASE_BODY = getArg('--body') || defaultNotes() ||
  `pi-client ${TAG}\n\n- 便携版：下载 pi-client.exe 双击即用，首次启动自动创建桌面快捷方式。\n- 压缩包：下载 pi-client-${VERSION}-win.zip 解压后运行 pi-client.exe。`;
const RELEASE_NAME = getArg('--name') || `pi 客户端 ${TAG}`;

const GITEE_BODY = RELEASE_BODY +
  `\n\n---\n\n**下载**\n\n- Gitee 仅提供便携单文件版：[pi-client.exe](https://gitee.com/${GITEE_OWNER}/${REPO}/releases/download/${TAG}/pi-client.exe)（Gitee 附件单文件上限 100 MB）\n- 免安装压缩包（zip）请在 GitHub 下载：https://github.com/${GITHUB_OWNER}/${REPO}/releases`;

const GITEE_MAX_BYTES = 100 * 1024 * 1024; // Gitee 单个附件上限 100 MB

function assetList() {
  const list = [];
  for (const p of ASSETS) {
    if (fs.existsSync(p) && fs.statSync(p).size > 0) list.push(p);
    else console.warn(`[skip] 缺少资产：${path.relative(ROOT, p)}`);
  }
  return list;
}

async function ghApi(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'pi-client-release',
      ...(options.headers || {})
    }
  });
  return res;
}

async function publishGithub(token) {
  const base = `https://api.github.com/repos/${GITHUB_OWNER}/${REPO}`;
  console.log(`\n==> GitHub: ${GITHUB_OWNER}/${REPO} ${TAG}`);

  let release = null;
  const existing = await ghApi(`${base}/releases/tags/${TAG}`, token);
  if (existing.ok) {
    release = await existing.json();
    console.log(`已存在 Release #${release.id}，复用。`);
  } else {
    const res = await ghApi(`${base}/releases`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: TAG,
        name: RELEASE_NAME,
        body: RELEASE_BODY,
        draft: false,
        prerelease: false
      })
    });
    if (!res.ok) {
      throw new Error(`创建 GitHub Release 失败: ${res.status} ${await res.text()}`);
    }
    release = await res.json();
    console.log(`已创建 Release #${release.id}`);
  }

  const uploaded = new Map((release.assets || []).map((a) => [a.name, a.id]));
  for (const file of assetList()) {
    const name = path.basename(file);
    if (uploaded.has(name)) {
      if (!REPLACE) {
        console.log(`[skip] 已上传：${name}`);
        continue;
      }
      console.log(`删除旧资产：${name} ...`);
      const del = await ghApi(`${base}/releases/assets/${uploaded.get(name)}`, token, { method: 'DELETE' });
      if (!del.ok && del.status !== 404) {
        throw new Error(`删除旧资产 ${name} 失败: ${del.status} ${await del.text()}`);
      }
    }
    const uploadUrl = String(release.upload_url).replace(/\{.*\}$/, `?name=${encodeURIComponent(name)}`);
    console.log(`上传 ${name} (${(fs.statSync(file).size / 1048576).toFixed(1)} MB) ...`);
    const res = await ghApi(uploadUrl, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: fs.readFileSync(file)
    });
    if (!res.ok) {
      throw new Error(`上传 ${name} 失败: ${res.status} ${await res.text()}`);
    }
    console.log(`[ok] ${name}`);
  }
  console.log(`GitHub Release: ${release.html_url || `https://github.com/${GITHUB_OWNER}/${REPO}/releases/tag/${TAG}`}`);
}

async function giteeApi(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { 'User-Agent': 'pi-client-release', ...(options.headers || {}) }
  });
  return res;
}

async function publishGitee(token) {
  const base = `https://gitee.com/api/v5/repos/${GITEE_OWNER}/${REPO}`;
  console.log(`\n==> Gitee: ${GITEE_OWNER}/${REPO} ${TAG}`);

  let release = null;
  const listRes = await giteeApi(`${base}/releases?access_token=${encodeURIComponent(token)}&page=1&per_page=100`);
  if (listRes.ok) {
    const list = await listRes.json();
    if (Array.isArray(list)) release = list.find((r) => r.tag_name === TAG) || null;
  }
  if (release) {
    console.log(`已存在 Release #${release.id}，复用。`);
    if (REPLACE) {
      const patch = new URLSearchParams({
        access_token: token,
        tag_name: TAG,
        name: RELEASE_NAME,
        body: GITEE_BODY,
        prerelease: 'false'
      });
      const pres = await giteeApi(`${base}/releases/${release.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: patch.toString()
      });
      if (!pres.ok) console.warn(`[warn] 更新 Release 说明失败: ${pres.status}`);
    }
  } else {
    const params = new URLSearchParams({
      access_token: token,
      tag_name: TAG,
      name: RELEASE_NAME,
      body: GITEE_BODY,
      target_commitish: 'main',
      prerelease: 'false'
    });
    const res = await giteeApi(`${base}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });
    if (!res.ok) {
      throw new Error(`创建 Gitee Release 失败: ${res.status} ${await res.text()}`);
    }
    release = await res.json();
    console.log(`已创建 Release #${release.id}`);
  }

  // release.assets 里没有附件 id，需单独拉取（用于 --replace 删除旧附件）
  const uploaded = new Map();
  const attRes = await giteeApi(
    `${base}/releases/${release.id}/attach_files?access_token=${encodeURIComponent(token)}`
  );
  if (attRes.ok) {
    const list = await attRes.json();
    if (Array.isArray(list)) list.forEach((a) => uploaded.set(a.name, a.id));
  }
  for (const file of assetList()) {
    const name = path.basename(file);
    const size = fs.statSync(file).size;
    if (size > GITEE_MAX_BYTES) {
      console.warn(`[skip] ${name} 超过 Gitee 100 MB 附件上限（${(size / 1048576).toFixed(1)} MB），仅上传 GitHub`);
      continue;
    }
    if (uploaded.has(name)) {
      if (!REPLACE) {
        console.log(`[skip] 已上传：${name}`);
        continue;
      }
      console.log(`删除旧资产：${name} ...`);
      const del = await giteeApi(
        `${base}/releases/${release.id}/attach_files/${uploaded.get(name)}?access_token=${encodeURIComponent(token)}`,
        { method: 'DELETE' }
      );
      if (!del.ok && del.status !== 404) {
        throw new Error(`删除旧资产 ${name} 失败: ${del.status} ${await del.text()}`);
      }
    }
    console.log(`上传 ${name} (${(fs.statSync(file).size / 1048576).toFixed(1)} MB) ...`);
    const form = new FormData();
    form.append('access_token', token);
    form.append('file', new Blob([fs.readFileSync(file)]), name);
    const res = await giteeApi(`${base}/releases/${release.id}/attach_files`, {
      method: 'POST',
      body: form
    });
    if (!res.ok) {
      throw new Error(`上传 ${name} 失败: ${res.status} ${await res.text()}`);
    }
    console.log(`[ok] ${name}`);
  }
  console.log(`Gitee Release: https://gitee.com/${GITEE_OWNER}/${REPO}/releases/tag/${TAG}`);
}

(async () => {
  const ghToken = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const giteeToken = process.env.GITEE_TOKEN;
  let failed = false;

  if (ONLY !== 'gitee') {
    if (!ghToken) console.warn('[skip] 未设置 GH_TOKEN，跳过 GitHub');
    else {
      try {
        await publishGithub(ghToken);
      } catch (err) {
        failed = true;
        console.error('[error] GitHub:', err.message);
      }
    }
  }

  if (ONLY !== 'github') {
    if (!giteeToken) console.warn('[skip] 未设置 GITEE_TOKEN，跳过 Gitee');
    else {
      try {
        await publishGitee(giteeToken);
      } catch (err) {
        failed = true;
        console.error('[error] Gitee:', err.message);
      }
    }
  }

  process.exit(failed ? 1 : 0);
})();
