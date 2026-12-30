import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
const scheduleStart = app.indexOf('const schedule = (');
const settingsStart = app.indexOf('const settings = (', scheduleStart);
const locatorSettingsStart = app.indexOf('const locatorSettings = (', settingsStart);

assert.ok(scheduleStart >= 0 && settingsStart > scheduleStart && locatorSettingsStart > settingsStart,
  'AppRuntime musi zawierać rozdzielone widoki Grafik i Ustawienia');

const scheduleView = app.slice(scheduleStart, settingsStart);
const settingsView = app.slice(settingsStart, locatorSettingsStart);

test('ustawienia generatora są dostępne w rozwijanym panelu zakładki Grafik', () => {
  for (const label of [
    'Domyślny magazyn',
    'Godziny zmian:',
    '⚡ Warunki generatora',
    'Generuj kolejne tygodnie automatycznie',
    'Zezwalaj na 24h / dwie zmiany tej samej osoby',
    'Propozycje zamian'
  ]) {
    assert.ok(scheduleView.includes(label), `Brak przeniesionej kontrolki: ${label}`);
  }
  assert.match(scheduleView, /showScheduleControls\s*\?/);
  assert.match(scheduleView, /setShowScheduleControls\(value=>!value\)/);
});

test('przeniesione kontrolki nie są zdublowane w zakładce Ustawienia', () => {
  for (const label of [
    'Domyślny magazyn',
    'Godziny zmian:',
    '⚡ Warunki generatora',
    'Generuj kolejne tygodnie automatycznie',
    'Zezwalaj na 24h / dwie zmiany tej samej osoby',
    'Propozycje zamian',
    'Moje propozycje zamian'
  ]) {
    assert.ok(!settingsView.includes(label), `Kontrolka nadal występuje w Ustawieniach: ${label}`);
  }
  assert.ok(settingsView.includes('Mój profil'), 'Ustawienia profilu pozostają w dotychczasowej zakładce');
  assert.ok(settingsView.includes('Pracownicy wpisywani do grafiku'), 'Zarządzanie pracownikami pozostaje poza zakresem GP 2');
});

test('przeniesienie nie usuwa istniejących handlerów, uprawnień ani zapisów ustawień', () => {
  for (const token of [
    'onPress={()=>changeRotation(k)}',
    'changeWeekWarehouse(w)',
    'onPress={regenerate}',
    'onPress={()=>setConditionModal(true)}',
    'setAutoGenerateWeeks(v=>!v)',
    'setAllow24h(v=>!v)',
    'onPress={()=>approveProposal(p)}',
    'onPress={()=>rejectProposal(p.id)}'
  ]) {
    assert.ok(scheduleView.includes(token), `Brak dotychczasowego handlera: ${token}`);
  }
  assert.match(scheduleView, /disabled={readOnly}[^\n]*setConditionModal\(true\)/);
  assert.match(scheduleView, /CENTRAL_API_ENABLED && cloudRole==='admin'/);
  assert.ok(app.includes('settingsHydratedRef.current = true'));
  assert.ok(app.includes('setCloudSettingsReady(true)'));
});
