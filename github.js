// github.js — reads/writes a multi-sheet Excel (.xlsx) workbook in a
// GitHub repo, used as the app's "database". Requires the SheetJS (XLSX)
// library to be loaded globally before this module runs (see index.html).
// Auth is a fine-grained Personal Access Token, entered once by the user
// and kept only in their browser's localStorage.

const API = 'https://api.github.com';
const DATA_PATH = 'ledger-data.xlsx';
const CONFIG_KEY = 'ledger_github_config';

const emptyData = () => ({
  people: [],
  groups: [],
  expenses: [],
  settlements: [],
  activityLog: []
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

export async function testConnection() {
  const config = getConfig();
  if (!config) throw new Error('No config set.');
  const res = await apiFetch(`/repos/${config.owner}/${config.repo}`);
  if (res.status === 404) {
    throw new Error("Repo not found — check the owner/repo name, and make sure the token has access to it.");
  }
  return true;
}

// ---------- data <-> workbook conversion ----------

function dataToWorkbook(data) {
  const wb = XLSX.utils.book_new();

  const peopleRows = data.people.map((p) => ({ id: p.id, name: p.name }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(peopleRows), 'People');

  const groupRows = data.groups.map((g) => ({ id: g.id, name: g.name, memberIds: g.memberIds.join(';') }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(groupRows), 'Groups');

  const expenseRows = data.expenses.map((e) => ({
    id: e.id,
    groupId: e.groupId,
    description: e.description,
    amount: e.amount,
    paidBy: e.paidBy,
    splitType: e.splitType,
    shares: JSON.stringify(e.shares),
    date: e.date
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expenseRows), 'Expenses');

  const settlementRows = data.settlements.map((s) => ({
    id: s.id, groupId: s.groupId, from: s.from, to: s.to, amount: s.amount, date: s.date
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(settlementRows), 'Settlements');

  const logRows = (data.activityLog || []).map((l) => ({
    id: l.id, timestamp: l.timestamp, groupId: l.groupId || '', type: l.type, message: l.message
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(logRows), 'ActivityLog');

  return wb;
}

function sheetRows(wb, name) {
  const ws = wb.Sheets[name];
  return ws ? XLSX.utils.sheet_to_json(ws) : [];
}

function workbookToData(wb) {
  const people = sheetRows(wb, 'People').map((r) => ({ id: String(r.id), name: String(r.name) }));

  const groups = sheetRows(wb, 'Groups').map((r) => ({
    id: String(r.id),
    name: String(r.name),
    memberIds: String(r.memberIds || '').split(';').filter(Boolean)
  }));

  const expenses = sheetRows(wb, 'Expenses').map((r) => ({
    id: String(r.id),
    groupId: String(r.groupId),
    description: String(r.description),
    amount: Number(r.amount),
    paidBy: String(r.paidBy),
    splitType: String(r.splitType),
    shares: JSON.parse(r.shares || '{}'),
    date: String(r.date)
  }));

  const settlements = sheetRows(wb, 'Settlements').map((r) => ({
    id: String(r.id),
    groupId: String(r.groupId),
    from: String(r.from),
    to: String(r.to),
    amount: Number(r.amount),
    date: String(r.date)
  }));

  const activityLog = sheetRows(wb, 'ActivityLog').map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    groupId: r.groupId ? String(r.groupId) : null,
    type: String(r.type),
    message: String(r.message)
  }));

  return { people, groups, expenses, settlements, activityLog };
}

// ---------- load / save ----------

export async function loadData() {
  const config = getConfig();
  const res = await apiFetch(`/repos/${config.owner}/${config.repo}/contents/${DATA_PATH}?ref=${config.branch}`);

  if (res.status === 404) {
    const data = emptyData();
    await writeFile(data, null, 'Initialize ledger workbook');
    return data;
  }

  const json = await res.json();
  const base64 = json.content.replace(/\n/g, '');
  const wb = XLSX.read(base64, { type: 'base64' });
  return workbookToData(wb);
}

async function writeFile(data, sha, message) {
  const config = getConfig();
  const wb = dataToWorkbook(data);
  const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });

  const body = { message, content: base64, branch: config.branch };
  if (sha) body.sha = sha;

  return apiFetch(`/repos/${config.owner}/${config.repo}/contents/${DATA_PATH}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

async function currentSha() {
  const config = getConfig();
  const getRes = await apiFetch(`/repos/${config.owner}/${config.repo}/contents/${DATA_PATH}?ref=${config.branch}`);
  return getRes.status === 404 ? null : (await getRes.json()).sha;
}

// The actual save, with a retry if GitHub reports the file changed under us
// (a 409 — e.g. two saves overlapped, or the file was edited elsewhere).
async function doSave(data, attempt = 1) {
  const sha = await currentSha();
  try {
    await writeFile(data, sha, `Update ledger — ${new Date().toISOString()}`);
  } catch (err) {
    const isConflict = /GitHub API error 409/.test(err.message);
    if (isConflict && attempt < 5) {
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
      return doSave(data, attempt + 1);
    }
    throw err;
  }
}

// Saves are queued and run one at a time — without this, two saves fired
// close together (e.g. adding two expenses quickly) can both read the same
// starting version and race each other, which is what produces a 409.
let saveQueue = Promise.resolve();

export function saveData(data) {
  const run = saveQueue.catch(() => {}).then(() => doSave(data));
  saveQueue = run.catch(() => {});
  return run;
}
