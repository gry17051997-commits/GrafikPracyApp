const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const runtimePath = path.join(__dirname, '..', 'AppRuntime.js');
const runtime = fs.readFileSync(runtimePath, 'utf8');

test('GP 1: wskazane sekcje i akcje nie występują w renderowanym UI', () => {
  for (const label of [
    'Ostatnie raporty WhatsApp',
    'Centrum sterowania',
    'Zarządzanie długiem (Ledger)',
    '📋 Raporty godzinowe',
    'Kopia zapasowa JSON',
    'Udostępnij backup',
  ]) {
    assert.equal(runtime.includes(label), false, 'UI nadal zawiera: ' + label);
  }
});

test('GP 1: dane Ledger i logika rozliczeń pozostają w aplikacji', () => {
  for (const marker of [
    'recoveryBalances',
    'recoveryLedger',
    'normalizeRecoveryBalances',
    'normalizeRecoveryLedger',
    'appendRecoveryLedger',
    'recoveryLedgerDialog',
  ]) {
    assert.equal(runtime.includes(marker), true, 'Brakuje zachowanej logiki: ' + marker);
  }
});

test('GP 1: mechanizmy tworzenia i odtwarzania kopii pozostają w kodzie', () => {
  for (const marker of [
    'buildBackupPayload',
    'const createBackup =',
    'const shareBackup =',
    'const restoreBackup =',
  ]) {
    assert.equal(runtime.includes(marker), true, 'Brakuje mechanizmu backupu: ' + marker);
  }
});

test('GP 1: stan i mechanizmy raportów pozostają zachowane', () => {
  for (const marker of [
    'reportHistory',
    'reportGroupLink',
    'reportsEnabled',
    'reportAlarmDialog',
  ]) {
    assert.equal(runtime.includes(marker), true, 'Brakuje zachowanej logiki raportów: ' + marker);
  }
});
