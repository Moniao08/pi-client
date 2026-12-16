const https = require('https');

const GITEE_OWNER = 'zhang-yj08';
const GITHUB_OWNER = 'Moniao08';
const REPO = 'pi-client';

function fetchJson(url, timeoutMs = 8000, accept = 'application/json') {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'pi-client/2.0',
        Accept: accept
      }
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        fetchJson(res.headers.location, timeoutMs, accept).then(resolve, reject);
        return;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('请求超时'));
    });
    req.on('error', reject);
  });
}

function parseVersionParts(v) {
  const parts = [0, 0, 0];
  if (!v) return parts;
  const clean = String(v).trim().replace(/^v/i, '');
  const segs = clean.split('.');
  for (let i = 0; i < 3 && i < segs.length; i++) {
    const m = segs[i].match(/^\d+/);
    parts[i] = m ? parseInt(m[0], 10) : 0;
  }
  return parts;
}

function isNewer(latest, current) {
  const a = parseVersionParts(latest);
  const b = parseVersionParts(current);
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

function pickAssets(assets) {
  // 只认发行版附件（pi-client*.exe / pi-client*.zip），避免把 Gitee 自动生成的源码包当安装包
  const list = Array.isArray(assets) ? assets : [];
  const find = (ext) => list.find((a) => {
    const name = String((a && a.name) || '').toLowerCase();
    return name.startsWith('pi-client') && name.endsWith(ext);
  });
  return { exeAsset: find('.exe') || null, zipAsset: find('.zip') || null };
}

async function tryGitee(timeoutMs) {
  try {
    const url = `https://gitee.com/api/v5/repos/${GITEE_OWNER}/${REPO}/releases/latest`;
    const d = await fetchJson(url, timeoutMs, 'application/json');
    if (!d || !d.tag_name) return null;
    const { exeAsset, zipAsset } = pickAssets(d.assets);
    return {
      source: 'Gitee',
      version: d.tag_name,
      name: d.name || d.tag_name,
      body: d.body || '',
      exeUrl: exeAsset ? exeAsset.browser_download_url : null,
      zipUrl: zipAsset ? zipAsset.browser_download_url : null,
      pageUrl: `https://gitee.com/${GITEE_OWNER}/${REPO}/releases`
    };
  } catch {
    return null;
  }
}

async function tryGithub(timeoutMs) {
  try {
    const url = `https://api.github.com/repos/${GITHUB_OWNER}/${REPO}/releases/latest`;
    const d = await fetchJson(url, timeoutMs, 'application/vnd.github+json');
    if (!d || !d.tag_name) return null;
    const { exeAsset, zipAsset } = pickAssets(d.assets);
    return {
      source: 'GitHub',
      version: d.tag_name,
      name: d.name || d.tag_name,
      body: d.body || '',
      exeUrl: exeAsset ? exeAsset.browser_download_url : null,
      zipUrl: zipAsset ? zipAsset.browser_download_url : null,
      pageUrl: d.html_url || `https://github.com/${GITHUB_OWNER}/${REPO}/releases`
    };
  } catch {
    return null;
  }
}

async function checkLatest(timeoutMs = 8000) {
  // 同时查询 Gitee 与 GitHub，取版本号更高的那个；版本相同则优先 Gitee（国内下载更快）
  const [gitee, github] = await Promise.all([
    tryGitee(timeoutMs),
    tryGithub(timeoutMs)
  ]);
  if (!gitee) return github;
  if (!github) return gitee;
  if (isNewer(github.version, gitee.version)) return github;
  if (isNewer(gitee.version, github.version)) return gitee;
  // 版本相同：优先 Gitee，但缺失的下载链接（如 zip 因 100 MB 限制只在 GitHub）用 GitHub 补齐
  return {
    ...gitee,
    exeUrl: gitee.exeUrl || github.exeUrl,
    zipUrl: gitee.zipUrl || github.zipUrl
  };
}

module.exports = {
  checkLatest,
  isNewer
};
