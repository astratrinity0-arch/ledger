import * as Store from './github.js';
import { computeBalances, simplifyDebts, computeShares } from './splitter.js';

const YOU = 'you';

let data = { people: [], groups: [], expenses: [], settlements: [], activityLog: [] };
let saveTimer = null;
let editingGroupId = null;
let editingExpenseId = null;

// ---------- small helpers ----------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
const fmt = (n) => `₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const nameOf = (id) => (id === YOU ? 'You' : (data.people.find((p) => p.id === id)?.name || 'Unknown'));
const uid = () => Math.random().toString(36).slice(2, 10);
const fmtTime = (iso) => {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 2400);
}

function logActivity(type, message, groupId = null) {
  data.activityLog.push({
    id: uid(),
    timestamp: new Date().toISOString(),
    groupId,
    type,
    message
  });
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
    if (!data.activityLog) data.activityLog = [];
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
      if (btn.dataset.tab === 'add-expense' && !editingExpenseId) populateExpenseForm();
    });
  });
}

function goToTab(tabName) {
  $(`.tab-btn[data-tab="${tabName}"]`).click();
}

// ============================================================
// RENDER: DASHBOARD
// ============================================================
function renderDashboard() {
  let overall = 0;
  const allDebtRows = [];

  for (const group of data.groups) {
    const expenses = data.expenses.filter((e) => e.groupId === group.id);
    const settlements = data.settlements.filter((s) => s.groupId === group.id);
    const net = computeBalances(group.memberIds, expenses, settlements);
    overall += net[YOU] || 0;

    const debts = simplifyDebts(net).map((d) => ({ ...d, groupId: group.id, groupName: group.name }));
    allDebtRows.push(...debts.filter((d) => d.from === YOU || d.to === YOU));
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

  renderActivityLog($('#recent-activity'), data.activityLog, 10);
}

function renderActivityLog(container, entries, limit) {
  container.innerHTML = '';
  const sorted = entries.slice().sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  const shown = limit ? sorted.slice(0, limit) : sorted;
  if (shown.length === 0) {
    container.innerHTML = '<p class="empty-state">No activity yet.</p>';
    return;
  }
  shown.forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'log-entry';
    row.innerHTML = `
      <span class="log-msg">${escapeHtml(entry.message)}</span>
      <span class="log-time">${fmtTime(entry.timestamp)}</span>
    `;
    container.appendChild(row);
  });
}

async function settleUp(groupId, from, to, amount) {
  const id = uid();
  data.settlements.push({ id, groupId, from, to, amount, date: new Date().toISOString() });
  logActivity('settlement_added', `${nameOf(from)} paid ${nameOf(to)} ${fmt(amount)}`, groupId);
  queueSave();
  renderAll();
  toast(`Marked ${fmt(amount)} settled.`);
}

function deleteSettlement(settlement) {
  if (!confirm(`Remove this settlement (${nameOf(settlement.from)} → ${nameOf(settlement.to)}, ${fmt(settlement.amount)})?`)) return;
  data.settlements = data.settlements.filter((s) => s.id !== settlement.id);
  logActivity('settlement_removed', `Removed settlement: ${nameOf(settlement.from)} → ${nameOf(settlement.to)}, ${fmt(settlement.amount)}`, settlement.groupId);
  queueSave();
  renderAll();
  renderGroupDetail(settlement.groupId);
  toast('Settlement removed.');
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
  const groupLog = data.activityLog.filter((l) => l.groupId === group.id);

  detail.innerHTML = `
    <div class="group-detail-card">
      <div class="panel-header">
        <h3 style="margin:0;">${escapeHtml(group.name)}</h3>
        <div class="item-actions">
          <button id="edit-group-btn" class="icon-btn">Edit</button>
          <button id="delete-group-btn" class="icon-btn danger">Delete</button>
        </div>
      </div>
      <div class="members-line">${group.memberIds.map(nameOf).join(', ')}</div>
      <h4 style="margin:16px 0 8px;font-size:14px;">Balances</h4>
      <div class="card-list" id="gd-balances"></div>
      <h4 style="margin:18px 0 8px;font-size:14px;">Who pays whom</h4>
      <div class="card-list" id="gd-debts"></div>
      <h4 style="margin:18px 0 8px;font-size:14px;">Expenses</h4>
      <div class="card-list" id="gd-expenses"></div>
      <h4 style="margin:18px 0 8px;font-size:14px;">Settlements</h4>
      <div class="card-list" id="gd-settlements"></div>
      <h4 style="margin:18px 0 8px;font-size:14px;">Activity log</h4>
      <div class="card-list" id="gd-log"></div>
    </div>
  `;

  $('#edit-group-btn').addEventListener('click', () => openGroupModal(group.id));
  $('#delete-group-btn').addEventListener('click', () => deleteGroup(group.id));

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
          <span class="item-sub">paid by ${nameOf(e.paidBy)} · ${fmtTime(e.date)}</span>
        </div>
        <span class="item-amount neutral">${fmt(e.amount)}</span>
      `;
      const actions = document.createElement('div');
      actions.className = 'item-actions';
      const editBtn = document.createElement('button');
      editBtn.className = 'icon-btn';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => editExpense(e.id));
      const delBtn = document.createElement('button');
      delBtn.className = 'icon-btn danger';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => deleteExpense(e.id));
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      row.appendChild(actions);
      expWrap.appendChild(row);
    });

  const settleWrap = $('#gd-settlements');
  if (settlements.length === 0) settleWrap.innerHTML = '<p class="empty-state">No settlements recorded yet.</p>';
  settlements
    .slice()
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .forEach((s) => {
      const row = document.createElement('div');
      row.className = 'item-card';
      row.style.cursor = 'default';
      row.innerHTML = `
        <div class="item-main">
          <span class="item-title">${nameOf(s.from)} → ${nameOf(s.to)}</span>
          <span class="item-sub">${fmtTime(s.date)}</span>
        </div>
        <span class="item-amount neutral">${fmt(s.amount)}</span>
      `;
      const delBtn = document.createElement('button');
      delBtn.className = 'icon-btn danger';
      delBtn.textContent = 'Undo';
      delBtn.addEventListener('click', () => deleteSettlement(s));
      row.appendChild(delBtn);
      settleWrap.appendChild(row);
    });

  renderActivityLog($('#gd-log'), groupLog, null);
}

function deleteExpense(expenseId) {
  const e = data.expenses.find((x) => x.id === expenseId);
  if (!e) return;
  if (!confirm(`Delete expense "${e.description}" (${fmt(e.amount)})?`)) return;
  data.expenses = data.expenses.filter((x) => x.id !== expenseId);
  logActivity('expense_deleted', `Deleted expense "${e.description}" (${fmt(e.amount)}, paid by ${nameOf(e.paidBy)})`, e.groupId);
  queueSave();
  renderAll();
  renderGroupDetail(e.groupId);
  toast('Expense deleted.');
}

// ---------- new / edit group modal ----------
function initGroupModal() {
  $('#new-group-btn').addEventListener('click', () => openGroupModal(null));
  $('#cancel-group-btn').addEventListener('click', () => {
    editingGroupId = null;
    $('#modal-backdrop').classList.add('hidden');
  });

  $('#group-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const name = $('#group-name').value.trim();
    const memberIds = [YOU, ...Array.from($$('#group-members-checkboxes input:checked')).map((i) => i.value)];
    if (!name) return;

    if (editingGroupId) {
      const group = data.groups.find((g) => g.id === editingGroupId);
      const oldName = group.name;
      const oldMembers = new Set(group.memberIds);
      const newMembers = new Set(memberIds);
      const added = memberIds.filter((id) => !oldMembers.has(id)).map(nameOf);
      const removed = group.memberIds.filter((id) => !newMembers.has(id)).map(nameOf);

      group.name = name;
      group.memberIds = memberIds;

      let msg = oldName !== name ? `Renamed group "${oldName}" to "${name}"` : `Updated group "${name}"`;
      if (added.length) msg += `; added ${added.join(', ')}`;
      if (removed.length) msg += `; removed ${removed.join(', ')}`;
      logActivity('group_edited', msg, group.id);
      toast('Group updated.');
    } else {
      const id = uid();
      data.groups.push({ id, name, memberIds });
      logActivity('group_created', `Created group "${name}" with ${memberIds.map(nameOf).join(', ')}`, id);
      toast('Group created.');
    }

    editingGroupId = null;
    queueSave();
    $('#modal-backdrop').classList.add('hidden');
    renderAll();
  });
}

function openGroupModal(groupId) {
  editingGroupId = groupId;
  const group = groupId ? data.groups.find((g) => g.id === groupId) : null;

  $('#modal-backdrop').querySelector('h3').textContent = group ? 'Edit group' : 'New group';
  $('#group-name').value = group ? group.name : '';

  const box = $('#group-members-checkboxes');
  box.innerHTML = '';
  data.people.forEach((p) => {
    const checked = group ? group.memberIds.includes(p.id) : false;
    const label = document.createElement('label');
    label.innerHTML = `<input type="checkbox" value="${p.id}" ${checked ? 'checked' : ''}> ${escapeHtml(p.name)}`;
    box.appendChild(label);
  });
  if (data.people.length === 0) {
    box.innerHTML = '<p class="empty-state">Add some people first, on the People tab.</p>';
  }
  $('#modal-backdrop').classList.remove('hidden');
}

function deleteGroup(groupId) {
  const group = data.groups.find((g) => g.id === groupId);
  if (!group) return;
  const expenseCount = data.expenses.filter((e) => e.groupId === groupId).length;
  const settlementCount = data.settlements.filter((s) => s.groupId === groupId).length;
  if (!confirm(`Delete group "${group.name}"? This also deletes its ${expenseCount} expense(s) and ${settlementCount} settlement(s).`)) return;

  data.groups = data.groups.filter((g) => g.id !== groupId);
  data.expenses = data.expenses.filter((e) => e.groupId !== groupId);
  data.settlements = data.settlements.filter((s) => s.groupId !== groupId);
  logActivity('group_deleted', `Deleted group "${group.name}" (and ${expenseCount} expense(s), ${settlementCount} settlement(s))`, null);

  queueSave();
  $('#group-detail').innerHTML = '';
  renderAll();
  toast('Group deleted.');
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

    const actions = document.createElement('div');
    actions.className = 'item-actions';
    const editBtn = document.createElement('button');
    editBtn.className = 'icon-btn';
    editBtn.textContent = 'Rename';
    editBtn.addEventListener('click', () => startRenamePerson(card, p));
    const delBtn = document.createElement('button');
    delBtn.className = 'icon-btn danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => deletePerson(p.id));
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);
    card.appendChild(actions);
    wrap.appendChild(card);
  });
}

function startRenamePerson(card, person) {
  card.innerHTML = `
    <div class="inline-edit-row" style="width:100%;">
      <input type="text" value="${escapeHtml(person.name)}" class="rename-input">
      <button class="btn-primary btn-small save-rename-btn">Save</button>
      <button class="btn-ghost cancel-rename-btn" type="button">Cancel</button>
    </div>
  `;
  const input = card.querySelector('.rename-input');
  input.focus();
  input.select();

  card.querySelector('.save-rename-btn').addEventListener('click', () => {
    const newName = input.value.trim();
    if (!newName) return;
    if (newName !== person.name) {
      logActivity('person_edited', `Renamed person "${person.name}" to "${newName}"`, null);
      person.name = newName;
      queueSave();
    }
    renderAll();
  });
  card.querySelector('.cancel-rename-btn').addEventListener('click', () => renderPeople());
}

function deletePerson(personId) {
  const person = data.people.find((p) => p.id === personId);
  if (!person) return;
  const usedIn = data.groups.filter((g) => g.memberIds.includes(personId));
  if (usedIn.length > 0) {
    toast(`Remove ${person.name} from ${usedIn.map((g) => g.name).join(', ')} first.`);
    return;
  }
  if (!confirm(`Delete ${person.name}?`)) return;
  data.people = data.people.filter((p) => p.id !== personId);
  logActivity('person_deleted', `Deleted person "${person.name}"`, null);
  queueSave();
  renderAll();
  toast('Person deleted.');
}

function initPeopleForm() {
  $('#person-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = $('#person-name');
    const name = input.value.trim();
    if (!name) return;
    data.people.push({ id: uid(), name });
    logActivity('person_added', `Added person "${name}"`, null);
    input.value = '';
    queueSave();
    renderAll();
    toast('Person added.');
  });
}

// ============================================================
// ADD / EDIT EXPENSE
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

function updateExpenseFormForGroup(prefill) {
  const groupId = $('#exp-group').value;
  const group = data.groups.find((g) => g.id === groupId);
  const paidBySelect = $('#exp-paidby');
  if (!group) {
    paidBySelect.innerHTML = '';
    $('#exp-members-split').innerHTML = '';
    return;
  }
  paidBySelect.innerHTML = group.memberIds.map((id) => `<option value="${id}">${nameOf(id)}</option>`).join('');
  if (prefill && prefill.paidBy) paidBySelect.value = prefill.paidBy;
  renderSplitInputs(group, prefill);
}

function renderSplitInputs(group, prefill) {
  const splitType = $('#exp-split-type').value;
  const wrap = $('#exp-members-split');
  wrap.innerHTML = '';

  group.memberIds.forEach((id) => {
    const row = document.createElement('div');
    row.className = 'split-row';
    if (splitType === 'equal') {
      const wasIncluded = prefill ? Object.prototype.hasOwnProperty.call(prefill.shares || {}, id) : true;
      row.innerHTML = `<label><input type="checkbox" class="split-member" value="${id}" ${wasIncluded ? 'checked' : ''}> ${nameOf(id)}</label>`;
    } else if (splitType === 'exact') {
      const val = prefill && prefill.splitType === 'exact' ? (prefill.shares[id] ?? '') : '';
      row.innerHTML = `<label>${nameOf(id)}</label><input type="number" step="0.01" min="0" class="split-input" data-id="${id}" placeholder="0.00" value="${val}">`;
    } else if (splitType === 'percentage') {
      row.innerHTML = `<label>${nameOf(id)}</label><input type="number" step="0.1" min="0" max="100" class="split-input" data-id="${id}" placeholder="%">`;
    } else if (splitType === 'shares') {
      row.innerHTML = `<label>${nameOf(id)}</label><input type="number" step="1" min="0" class="split-input" data-id="${id}" placeholder="shares">`;
    }
    wrap.appendChild(row);
  });
}

function editExpense(expenseId) {
  const e = data.expenses.find((x) => x.id === expenseId);
  if (!e) return;
  editingExpenseId = expenseId;

  goToTab('add-expense');
  $('#expense-form-heading').textContent = 'Edit expense';
  $('#editing-banner').classList.remove('hidden');

  const groupSelect = $('#exp-group');
  groupSelect.innerHTML = data.groups.map((g) => `<option value="${g.id}">${escapeHtml(g.name)}</option>`).join('');
  groupSelect.value = e.groupId;
  groupSelect.disabled = true;

  $('#exp-description').value = e.description;
  $('#exp-amount').value = e.amount;
  $('#exp-split-type').value = e.splitType;

  updateExpenseFormForGroup(e);
}

function cancelEditExpense() {
  editingExpenseId = null;
  $('#expense-form-heading').textContent = 'Add an expense';
  $('#editing-banner').classList.add('hidden');
  $('#exp-group').disabled = false;
  $('#expense-form').reset();
  populateExpenseForm();
}

function initExpenseForm() {
  $('#cancel-edit-expense-btn').addEventListener('click', cancelEditExpense);

  $('#exp-group').addEventListener('change', () => updateExpenseFormForGroup());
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

    if (editingExpenseId) {
      const e = data.expenses.find((x) => x.id === editingExpenseId);
      const before = `${e.description}, ${fmt(e.amount)}, paid by ${nameOf(e.paidBy)}`;
      e.description = description;
      e.amount = amount;
      e.paidBy = paidBy;
      e.splitType = splitType;
      e.shares = shares;
      const after = `${description}, ${fmt(amount)}, paid by ${nameOf(paidBy)}`;
      logActivity('expense_edited', `Edited expense: "${before}" → "${after}"`, groupId);
      toast('Expense updated.');
      cancelEditExpense();
    } else {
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
      logActivity('expense_added', `Added expense "${description}" (${fmt(amount)}, paid by ${nameOf(paidBy)})`, groupId);
      toast('Expense added.');
      ev.target.reset();
      updateExpenseFormForGroup();
    }

    queueSave();
    renderAll();
    goToTab('dashboard');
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
}

initConnect();
initTabs();
initGroupModal();
initPeopleForm();
initExpenseForm();
