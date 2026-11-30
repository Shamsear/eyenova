// Inspect stale Snoonu ledger rows — rows where balanceBefore = balanceAfter
// (the stale snapshot bug) and referenceType = 'AGGREGATOR_PAYOUT' or 'AGGREGATOR_COMMISSION'
import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const env = fs.readFileSync('d:/billing/eyenova-web/.env', 'utf8');
const url = env.match(/NEXT_PUBLIC_SUPABASE_URL=(.+)/)?.[1]?.trim();
const key = env.match(/SUPABASE_SERVICE_ROLE_KEY=(.+)/)?.[1]?.trim();
const supabase = createClient(url, key);

// 1. Find stale rows grouped by their current timestamp + stmtRef
const { data: staleRows, error } = await supabase
  .from('FinancialAuditLedger')
  .select('id, timestamp, txType, amountQar, balanceBeforeQar, balanceAfterQar, cashBalanceAfterQar, bankBalanceAfterQar, referenceType, referenceId, notes')
  .or('referenceType.eq.AGGREGATOR_PAYOUT,referenceType.eq.AGGREGATOR_COMMISSION')
  .order('timestamp', { ascending: true });

if (error) { console.error('Query error:', error); process.exit(1); }

// Group by timestamp (each unique timestamp = one settlement batch)
const groups = {};
for (const r of staleRows) {
  const isStaleBug = Math.abs(r.balanceBeforeQar - r.balanceAfterQar) < 0.01;
  const ts = r.timestamp.substring(0, 19);
  if (!groups[ts]) groups[ts] = { rows: [], hasStale: false, staleCount: 0 };
  groups[ts].rows.push(r);
  if (isStaleBug) { groups[ts].hasStale = true; groups[ts].staleCount++; }
}

console.log('\n=== SNOONU SETTLEMENT GROUPS ===');
for (const [ts, g] of Object.entries(groups)) {
  const stmtRefs = [...new Set(g.rows.map(r => {
    const m = r.notes?.match(/Stmt: ([^,)]+)/); return m?.[1] ?? '?';
  }))].join(', ');
  const totalAmt = g.rows.filter(r => r.txType === 'SALE_REVENUE').reduce((s,r) => s + r.amountQar, 0);
  console.log(`\nTimestamp: ${ts}`);
  console.log(`  StmtRefs: ${stmtRefs}`);
  console.log(`  Row count: ${g.rows.length} (${g.staleCount} stale)`);
  console.log(`  Has stale bug: ${g.hasStale}`);
  console.log(`  Net revenue rows sum: ${totalAmt.toFixed(2)}`);
  console.log(`  Sample balanceBefore/After: ${g.rows[0]?.balanceBeforeQar} / ${g.rows[0]?.balanceAfterQar}`);
}

// 2. Find the actual settlement events from AuditLog to get real timestamps
const { data: auditRows, error: ae } = await supabase
  .from('AuditLog')
  .select('timestamp, action, entityType, entityId, details, operatorName')
  .ilike('action', '%AGGREGATOR%')
  .order('timestamp', { ascending: true });

console.log('\n=== AGGREGATOR AUDIT LOG ENTRIES ===');
if (ae) { console.error('AuditLog error:', ae); }
else {
  for (const a of (auditRows ?? [])) {
    console.log(`  ${a.timestamp} | ${a.action} | ${a.entityId} | ${a.operatorName} | ${a.details?.substring?.(0,80)}`);
  }
  if (!auditRows?.length) console.log('  (none found — trying broader search)');
}

// 3. Also check for any SETTLEMENT keyword in AuditLog
const { data: settleLogs } = await supabase
  .from('AuditLog')
  .select('timestamp, action, entityType, entityId, details, operatorName')
  .ilike('details', '%SNOONU%')
  .order('timestamp', { ascending: true });

console.log('\n=== SNOONU-RELATED AUDIT LOG ENTRIES ===');
for (const a of (settleLogs ?? [])) {
  console.log(`  ${a.timestamp} | ${a.action} | ${a.entityId} | ${a.details?.substring?.(0,100)}`);
}
if (!settleLogs?.length) console.log('  (none found)');

console.log('\nDone.');
