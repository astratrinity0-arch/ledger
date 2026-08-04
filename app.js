import * as Store from './github.js';
import { computeBalances, simplifyDebts, computeShares } from './splitter.js';

const YOU = 'you';

let data = { people: [], groups: [], expenses: [], settlements: [] };
let saveTimer = null;

// ---------- small helpers ----------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
const fmt = (n) => `$${Math.abs(n).toFixed(2)}`;
const nameOf = (id) => (id === YOU ? 'You' : (data.people.find((p) => p.id === id)?.name || 'Unknown'));
const uid = () => Math.random().toString(36).slice(2, 10);

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 2400);
}

function queueSave() {
  const indicator = $('#sync-indicator');
  indicator.textContent = '● saving…';
  indicator.classList.add('syncing');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await Store.saveData(data);
      indicator.textContent = '● synced';
      indicator.classList.remove('syncing');
    } catch (err) {
      console.error(err);
      indicator.textContent = '● save failed';
      toast("Couldn't save to GitHub — check your connection or token.");
    }
  }, 600);
}

// ============================================================
// CONNECT (GitHub config)
// ============================================================
function initConnect() {
  const existing = Store.getConfig();
  if (existing) {
    $('#cfg-owner').value = existing.owner;
    $('#cfg-repo').value = existing.repo;
    $('#cfg-branch').value = existing.branch;
    // don't prefill the token field — try connecting straight away
    attemptConnect(true);
  }

  $('#connect-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    Store.setConfig({
      owner: $('#cfg-owner').value,
      repo: $('#cfg-repo').value,
      token: $('#cfg-token').value,
      branch: $('#cfg-branch').value
    });
    await attemptConnect(false);
  });

  $('#signout-btn').addEventListener('click', () => {
    Store.clearConfig();
    $('#app-screen').classList.add('hidden');
    $('#signin-screen').classList.remove('hidden');
    $('#cfg-token').value = '';
  });
}

async function attemptConnect(silent) {
  const errEl = $('#connect-error');
  errEl.classList.add('hidden');
  try {
    await Store.testConnection();
    data = await Store.loadData();
    $('#signin-screen').classList.add('hidden');
    $('#app-screen').classList.remove('hidden');
    renderAll();
  } catch (err) {
    console.error(err);
    if (!silent) {
      errEl.textContent = err.message || 'Could not connect. Check your details and try again.';
      errEl.classList.remove('hidden');
    }
  }
}

// ============================================================
// TABS
// ============================================================
function initTabs() {
  $$('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.tab-btn').forEach((b) => b.classList.remove('active'));
      $$('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(`#tab-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'add-expense') populateExpenseForm();
    });
  });
}

// ============================================================
// RENDER: DASHBOARD
// ============================================================
function renderDashboard() {
  let overall = 0;
  const allDebtRows = [];
  const activity = [];

  for (const group of data.groups) {
    const expenses = data.expenses.filter((e) => e.groupId === group.id);
    const settlements = data.settlements.filter((s) => s.groupId === group.id);
    const net = computeBalances(group.memberIds, expenses, settlements);
    overall += net[YOU] || 0;

    const debts = simplifyDebts(net).map((d) => ({ ...d, groupId: group.id, groupName: group.name }));
    allDebtRows.push(...debts.filter((d) => d.from === YOU || d.to === YOU));

    expenses.forEach((e) => activity.push({ ...e, groupName: group.name }));
  }

  const amountEl = $('#overall-amount');
  const subEl = $('#overall-sub');
  amountEl.textContent = fmt(overall);
  amountEl.className = 'receipt-amount ' + (overall > 0.005 ? 'owed' : overall < -0.005 ? 'owe' : '');
  subEl.textContent =
    overall > 0.005 ? "you're owed, overall" : overall < -0.005 ? 'you owe, overall' : "you're all settled up";

  const debtsWrap = $('#simplified-debts');
  debtsWrap.innerHTML = '';
  if (allDebtRows.length === 0) {
    debtsWrap.innerHTML = '<p class="empty-state">Nothing to settle right now.</p>';
  } else {
    allDebtRows.forEach((d) => {
      const row = document.createElement('div');
      row.className = 'debt-row';
      row.innerHTML = `
        <span>${nameOf(d.from)}</span>
        <span class="arrow">→</span>
        <span>${nameOf(d.to)}</span>
        <span class="amt">${fmt(d.amount)}</span>
      `;
      const btn = document.createElement('button');
      btn.className = 'btn-ghost';
      btn.textContent = 'Settle';
      btn.addEventListener('click', () => settleUp(d.groupId, d.from, d.to, d.amount));
      row.appendChild(btn);
      debtsWrap.appendChild(row);
    });
  }

  const activityWrap = $('#recent-activity');
  activityWrap.innerHTML = '';
  activity
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 8)
    .forEach((e) => {
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `
        <div class="item-main">
          <span class="item-title">${escapeHtml(e.description)}</span>
          <span class="item-sub">${e.groupName} · paid by ${nameOf(e.paidBy)}</span>
        </div>
        <span class="item-amount neutral">${fmt(e.amount)}</span>
      `;
      activityWrap.appendChild(card);
    });
  if (activity.length === 0) activityWrap.innerHTML = '<p class="empty-state">No expenses logged yet.</p>';
}

async function settleUp(groupId, from, to, amount) {
  data.settlements.push({ id: uid(), groupId, from, to, amount, date: new Date().toISOString() });
  queueSave();
  renderAll();
  toast(`Marked ${fmt(amount)} settled.`);
}

// ============================================================
// RENDER: GROUPS
// ============================================================
function renderGroups() {
  const wrap = $('#groups-list');
  wrap.innerHTML = '';
  if (data.groups.length === 0) {
    wrap.innerHTML = '<p class="empty-state">No groups yet. Create one to start splitting.</p>';
  }
  data.groups.forEach((g) => {
    const expenses = data.expenses.filter((e) => e.groupId === g.id);
    const settlements = data.settlements.filter((s) => s.groupId === g.id);
    const net = computeBalances(g.memberIds, expenses, settlements);
    const mine = net[YOU] || 0;

    const card = document.createElement('div');
    card.className = 'item-card';
    card.innerHTML = `
      <div class="item-main">
        <span class="item-title">${escapeHtml(g.name)}</span>
        <span class="item-sub">${g.memberIds.length} people</span>
      </div>
      <span class="item-amount ${mine > 0.005 ? 'owed' : mine < -0.005 ? 'owe' : 'neutral'}">
        ${mine === 0 ? 'settled' : fmt(mine)}
      </span>
    `;
    card.addEventListener('click', () => renderGroupDetail(g.id));
    wrap.appendChild(card);
  });
}

function renderGroupDetail(groupId) {
  const group = data.groups.find((g) => g.id === groupId);
  const detail = $('#group-detail');
  if (!group) {
    detail.innerHTML = '';
    return;
  }
  const expenses = data.expenses.filter((e) => e.groupId === group.id);
  const settlements = data.settlements.filter((s) => s.groupId === group.id);
  const net = computeBalances(group.memberIds, expenses, settlements);
  const debts = simplifyDebts(net);

  detail.innerHTML = `
    <div class="group-detail-card">
      <h3>${escapeHtml(group.name)}</h3>
      <div class="members-line">${group.memberIds.map(nameOf).join(', ')}</div>
      <h4 style="margin:16px 0 8px;font-size:14px;">Balances</h4>
      <div class="card-list" id="gd-balances"></div>
      <h4 style="margin:18px 0 8px;font-size:14px;">Who pays whom</h4>
      <div class="card-list" id="gd-debts"></div>
      <h4 style="margin:18px 0 8px;font-size:14px;">Expenses</h4>
      <div class="card-list" id="gd-expenses"></div>
    </div>
  `;

  const balancesWrap = $('#gd-balances');
  group.memberIds.forEach((id) => {
    const amt = net[id] || 0;
    const row = document.createElement('div');
    row.className = 'item-card';
    row.style.cursor = 'default';
    row.innerHTML = `
      <div class="item-main"><span class="item-title">${nameOf(id)}</span></div>
      <span class="item-amount ${amt > 0.005 ? 'owed' : amt < -0.005 ? 'owe' : 'neutral'}">
        ${amt === 0 ? 'settled' : (amt > 0 ? 'gets back ' : 'owes ') + fmt(amt)}
      </span>
    `;
    balancesWrap.appendChild(row);
  });

  const debtsWrap = $('#gd-debts');
  if (debts.length === 0) debtsWrap.innerHTML = '<p class="empty-state">All settled up.</p>';
  debts.forEach((d) => {
    const row = document.createElement('div');
    row.className = 'debt-row';
    row.innerHTML = `<span>${nameOf(d.from)}</span><span class="arrow">→</span><span>${nameOf(d.to)}</span><span class="amt">${fmt(d.amount)}</span>`;
    const btn = document.createElement('button');
    btn.className = 'btn-ghost';
    btn.textContent = 'Settle';
    btn.addEventListener('click', () => settleUp(group.id, d.from, d.to, d.amount));
    row.appendChild(btn);
    debtsWrap.appendChild(row);
  });

  const expWrap = $('#gd-expenses');
  if (expenses.length === 0) expWrap.innerHTML = '<p class="empty-state">No expenses yet.</p>';
  expenses
    .slice()
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .forEach((e) => {
      const row = document.createElement('div');
      row.className = 'item-card';
      row.style.cursor = 'default';
      row.innerHTML = `
        <div class="item-main">
          <span class="item-title">${escapeHtml(e.description)}</span>
          <span class="item-sub">paid by ${nameOf(e.paidBy)}</span>
        </div>
        <span class="item-amount neutral">${fmt(e.amount)}</span>
      `;
      expWrap.appendChild(row);
    });
}

// ---------- new group modal ----------
function initGroupModal() {
  $('#new-group-btn').addEventListener('click', () => {
    const box = $('#group-members-checkboxes');
    box.innerHTML = '';
    data.people.forEach((p) => {
      const label = document.createElement('label');
      label.innerHTML = `<input type="checkbox" value="${p.id}"> ${escapeHtml(p.name)}`;
      box.appendChild(label);
    });
    if (data.people.length === 0) {
      box.innerHTML = '<p class="empty-state">Add some people first, on the People tab.</p>';
    }
    $('#group-name').value = '';
    $('#modal-backdrop').classList.remove('hidden');
  });

  $('#cancel-group-btn').addEventListener('click', () => $('#modal-backdrop').classList.add('hidden'));

  $('#group-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const name = $('#group-name').value.trim();
    const memberIds = [YOU, ...Array.from($$('#group-members-checkboxes input:checked')).map((i) => i.value)];
    if (!name) return;
    data.groups.push({ id: uid(), name, memberIds });
    queueSave();
    $('#modal-backdrop').classList.add('hidden');
    renderAll();
    toast('Group created.');
  });
}

// ============================================================
// RENDER: PEOPLE
// ============================================================
function renderPeople() {
  const wrap = $('#people-list');
  wrap.innerHTML = '';
  if (data.people.length === 0) {
    wrap.innerHTML = '<p class="empty-state">No people added yet.</p>';
  }
  data.people.forEach((p) => {
    const card = document.createElement('div');
    card.className = 'item-card';
    card.style.cursor = 'default';
    card.innerHTML = `<div class="item-main"><span class="item-title">${escapeHtml(p.name)}</span></div>`;
    wrap.appendChild(card);
  });
}

function initPeopleForm() {
  $('#person-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = $('#person-name');
    const name = input.value.trim();
    if (!name) return;
    data.people.push({ id: uid(), name });
    input.value = '';
    queueSave();
    renderAll();
    toast('Person added.');
  });
}

// ============================================================
// ADD EXPENSE
// ============================================================
function populateExpenseForm() {
  const groupSelect = $('#exp-group');
  groupSelect.innerHTML = data.groups
    .map((g) => `<option value="${g.id}">${escapeHtml(g.name)}</option>`)
    .join('');
  if (data.groups.length === 0) {
    groupSelect.innerHTML = '<option value="">Create a group first</option>';
  }
  updateExpenseFormForGroup();
}

function updateExpenseFormForGroup() {
  const groupId = $('#exp-group').value;
  const group = data.groups.find((g) => g.id === groupId);
  const paidBySelect = $('#exp-paidby');
  if (!group) {
    paidBySelect.innerHTML = '';
    $('#exp-members-split').innerHTML = '';
    return;
  }
  paidBySelect.innerHTML = group.memberIds.map((id) => `<option value="${id}">${nameOf(id)}</option>`).join('');
  renderSplitInputs(group);
}

function renderSplitInputs(group) {
  const splitType = $('#exp-split-type').value;
  const wrap = $('#exp-members-split');
  wrap.innerHTML = '';

  group.memberIds.forEach((id) => {
    const row = document.createElement('div');
    row.className = 'split-row';
    if (splitType === 'equal') {
      row.innerHTML = `<label><input type="checkbox" class="split-member" value="${id}" checked> ${nameOf(id)}</label>`;
    } else if (splitType === 'exact') {
      row.innerHTML = `<label>${nameOf(id)}</label><input type="number" step="0.01" min="0" class="split-input" data-id="${id}" placeholder="0.00">`;
    } else if (splitType === 'percentage') {
      row.innerHTML = `<label>${nameOf(id)}</label><input type="number" step="0.1" min="0" max="100" class="split-input" data-id="${id}" placeholder="%">`;
    } else if (splitType === 'shares') {
      row.innerHTML = `<label>${nameOf(id)}</label><input type="number" step="1" min="0" class="split-input" data-id="${id}" placeholder="shares">`;
    }
    wrap.appendChild(row);
  });
}

function initExpenseForm() {
  $('#exp-group').addEventListener('change', updateExpenseFormForGroup);
  $('#exp-split-type').addEventListener('change', () => {
    const group = data.groups.find((g) => g.id === $('#exp-group').value);
    if (group) renderSplitInputs(group);
  });

  $('#expense-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const groupId = $('#exp-group').value;
    const group = data.groups.find((g) => g.id === groupId);
    if (!group) {
      toast('Create a group first.');
      return;
    }
    const description = $('#exp-description').value.trim();
    const amount = parseFloat($('#exp-amount').value);
    const paidBy = $('#exp-paidby').value;
    const splitType = $('#exp-split-type').value;
    if (!description || !amount || amount <= 0) return;

    let shares;
    if (splitType === 'equal') {
      const checked = Array.from($$('.split-member:checked')).map((i) => i.value);
      if (checked.length === 0) {
        toast('Select at least one person to split with.');
        return;
      }
      shares = computeShares('equal', amount, checked, {});
    } else {
      const inputs = {};
      Array.from($$('.split-input')).forEach((i) => (inputs[i.dataset.id] = parseFloat(i.value) || 0));
      if (splitType === 'exact') {
        const sum = Object.values(inputs).reduce((a, b) => a + b, 0);
        if (Math.abs(sum - amount) > 0.02) {
          toast(`Exact amounts must add up to ${fmt(amount)} (currently ${fmt(sum)}).`);
          return;
        }
      }
      if (splitType === 'percentage') {
        const sum = Object.values(inputs).reduce((a, b) => a + b, 0);
        if (Math.abs(sum - 100) > 0.5) {
          toast(`Percentages must add up to 100% (currently ${sum}%).`);
          return;
        }
      }
      shares = computeShares(splitType, amount, group.memberIds, inputs);
    }

    data.expenses.push({
      id: uid(),
      groupId,
      description,
      amount,
      paidBy,
      splitType,
      shares,
      date: new Date().toISOString()
    });
    queueSave();
    ev.target.reset();
    updateExpenseFormForGroup();
    renderAll();
    toast('Expense added.');
    $('.tab-btn[data-tab="dashboard"]').click();
  });
}

// ============================================================
// UTIL + BOOTSTRAP
// ============================================================
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function renderAll() {
  renderDashboard();
  renderGroups();
  renderPeople();
  $('#group-detail').innerHTML = '';
}

initConnect();
initTabs();
initGroupModal();
initPeopleForm();
initExpenseForm();
