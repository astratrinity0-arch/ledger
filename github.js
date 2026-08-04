// github.js — reads/writes a single JSON file in a GitHub repo, used as
// the app's "database". Auth is a fine-grained Personal Access Token,
// entered once by the user and kept only in their browser's localStorage.

const API = 'https://api.github.com';
const DATA_PATH = 'data.json';
const CONFIG_KEY = 'ledger_github_config';

const emptyData = () => ({
  people: [],
  groups: [],
  expenses: [],
  settlements: []
});

export function getConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setConfig({ owner, repo, token, branch }) {
  const config = { owner: owner.trim(), repo: repo.trim(), token: token.trim(), branch: (branch || 'main').trim() };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  return config;
}

export function clearConfig() {
  localStorage.removeItem(CONFIG_KEY);
}

async function apiFetch(path, options = {}) {
  const config = getConfig();
  if (!config) throw new Error('Not connected to GitHub.');

  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.headers || {})
    }
  });

  if (!res.ok && res.status !== 404) {
    const body = await res.text();
    throw new Error(`GitHub API error ${res.status}: ${body}`);
  }
  return res;
}

// Verifies the token + repo are reachable before we commit to using them.
export async function testConnection() {
  const config = getConfig();
  if (!config) throw new Error('No config set.');
  const res = await apiFetch(`/repos/${config.owner}/${config.repo}`);
  if (res.status === 404) {
    throw new Error("Repo not found — check the owner/repo name, and make sure the token has access to it.");
  }
  return true;
}

function b64EncodeUnicode(str) {
  return btoa(unescape(encodeURIComponent(str)));
}

function b64DecodeUnicode(str) {
  return decodeURIComponent(escape(atob(str)));
}

export async function loadData() {
  const config = getConfig();
  const res = await apiFetch(`/repos/${config.owner}/${config.repo}/contents/${DATA_PATH}?ref=${config.branch}`);

  if (res.status === 404) {
    // First run — create the file with empty data.
    const data = emptyData();
    await writeFile(data, null, 'Initialize ledger data');
    return data;
  }

  const json = await res.json();
  const text = b64DecodeUnicode(json.content.replace(/\n/g, ''));
  try {
    return text ? JSON.parse(text) : emptyData();
  } catch {
    return emptyData();
  }
}

async function writeFile(data, sha, message) {
  const config = getConfig();
  const body = {
    message,
    content: b64EncodeUnicode(JSON.stringify(data, null, 2)),
    branch: config.branch
  };
  if (sha) body.sha = sha;

  const res = await apiFetch(`/repos/${config.owner}/${config.repo}/contents/${DATA_PATH}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return res.json();
}

export async function saveData(data) {
  const config = getConfig();
  // Need the current file's sha to update it safely.
  const getRes = await apiFetch(`/repos/${config.owner}/${config.repo}/contents/${DATA_PATH}?ref=${config.branch}`);
  const sha = getRes.status === 404 ? null : (await getRes.json()).sha;
  await writeFile(data, sha, `Update ledger data — ${new Date().toISOString()}`);
}
