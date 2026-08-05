// splitter.js — pure functions for computing balances and simplifying debts.
// No I/O here; easy to reuse in a future React Native app.

/**
 * Given expenses + settlements for a group, return net balance per person.
 * Positive = this person is owed money. Negative = this person owes money.
 */
export function computeBalances(memberIds, expenses, settlements) {
  const net = {};
  memberIds.forEach((id) => (net[id] = 0));

  for (const exp of expenses) {
    // payer is credited the full amount
    net[exp.paidBy] = (net[exp.paidBy] || 0) + exp.amount;
    // each share is debited from the person who owes it
    for (const [memberId, owed] of Object.entries(exp.shares)) {
      net[memberId] = (net[memberId] || 0) - owed;
    }
  }

  for (const s of settlements) {
    // "from" paid "to", so from's debt decreases (net increases toward 0),
    // to's credit decreases (net decreases toward 0)
    net[s.from] = (net[s.from] || 0) + s.amount;
    net[s.to] = (net[s.to] || 0) - s.amount;
  }

  // round to cents to avoid floating point dust
  for (const id of Object.keys(net)) {
    net[id] = Math.round(net[id] * 100) / 100;
  }
  return net;
}

/**
 * Greedy debt simplification: turns an N-way tangle of balances into the
 * minimum number of point-to-point payments.
 * Returns [{ from, to, amount }]
 */
export function simplifyDebts(net) {
  const creditors = [];
  const debtors = [];

  for (const [id, amount] of Object.entries(net)) {
    if (amount > 0.005) creditors.push({ id, amount });
    else if (amount < -0.005) debtors.push({ id, amount: -amount });
  }

  creditors.sort((a, b) => b.amount - a.amount);
  debtors.sort((a, b) => b.amount - a.amount);

  const transactions = [];
  let i = 0, j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const amount = Math.min(debtor.amount, creditor.amount);

    if (amount > 0.005) {
      transactions.push({
        from: debtor.id,
        to: creditor.id,
        amount: Math.round(amount * 100) / 100
      });
    }

    debtor.amount -= amount;
    creditor.amount -= amount;

    if (debtor.amount <= 0.005) i++;
    if (creditor.amount <= 0.005) j++;
  }

  return transactions;
}

/**
 * Split an amount among member ids according to a split type.
 * Returns { memberId: amountOwed }
 */
export function computeShares(splitType, amount, memberIds, inputs) {
  const shares = {};

  if (splitType === 'equal') {
    const per = Math.round((amount / memberIds.length) * 100) / 100;
    let remainder = Math.round(amount * 100) - per * 100 * memberIds.length;
    memberIds.forEach((id, idx) => {
      shares[id] = per + (idx < remainder ? 0.01 : 0);
    });
  } else if (splitType === 'exact') {
    memberIds.forEach((id) => (shares[id] = Math.round((inputs[id] || 0) * 100) / 100));
  } else if (splitType === 'percentage') {
    memberIds.forEach((id) => {
      const pct = inputs[id] || 0;
      shares[id] = Math.round(amount * (pct / 100) * 100) / 100;
    });
  } else if (splitType === 'shares') {
    const totalShares = memberIds.reduce((sum, id) => sum + (inputs[id] || 0), 0) || 1;
    memberIds.forEach((id) => {
      shares[id] = Math.round(amount * ((inputs[id] || 0) / totalShares) * 100) / 100;
    });
  }

  return shares;
}
