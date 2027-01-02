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

test('E3: Android i WWW zachowują nawigację oraz uprawnienia roli locator', () => {
  const vm = require('node:vm');
  const webStart = runtime.indexOf("{Platform.OS==='web' && <View style={S.webNav}>");
  const mobileStart = runtime.indexOf("{Platform.OS!=='web' && <View style={[S.nav,");
  assert.ok(webStart >= 0 && mobileStart > webStart, 'Brakuje aktywnej nawigacji jednej z platform');

  for (const [platform, section, autoLabel, settingsLabel] of [
    ['web', runtime.slice(webStart, mobileStart), 'Auto / GPS', 'Ustawienia'],
    ['mobile', runtime.slice(mobileStart, runtime.indexOf('const S = StyleSheet.create', mobileStart)), 'Auto', 'Ustaw.'],
  ]) {
    const source = section.match(/\{\s*(\[\s*\['teraz'[\s\S]+?\])\.map\(\(\[key,icon,label\]\)/);
    assert.ok(source, platform + ': brakuje listy zakładek');
    for (const role of ['admin', 'employee', 'guest', 'locator']) {
      const tabs = vm.runInNewContext(source[1], {cloudRole: role, canViewMine:['admin','employee'].includes(role)}, {timeout: 1000});
      const actual = Array.from(tabs, ([key, , label]) => [key, label]);
      const restricted = role === 'locator';
      assert.deepEqual(actual, [
        ['teraz', 'Teraz'],
        ...(restricted ? [] : [['grafik', 'Grafik']]),
        ['auto', autoLabel],
        ...(restricted ? [] : [['summary', 'Mój tydzień']]),
        ...(['admin','employee'].includes(role) ? [['moje','MOJE']] : []),
        ['ustawienia', settingsLabel],
      ], platform + ': błędne zakładki dla roli ' + role);
    }
    assert.match(section, /accessibilityRole="button"\s+accessibilityLabel=\{label\}\s+accessibilityState=\{\{selected:tab===key\}\}/);
    assert.match(section, /onPress=\{\(\)=>setTab\(key\)\}/);
    if (platform === 'mobile') {
      assert.match(section, /<Text numberOfLines=\{2\} style=\{\[S\.navText,/);
      assert.match(section, /paddingBottom:Math\.max\(insets\.bottom,4\)/);
    }
  }

  // Chroni statyczną konfigurację obszaru systemowego, nie zastępuje testu renderowania.
  assert.match(runtime, /<SafeAreaView edges=\{\['top','left','right'\]\} style=\{S\.container\}>/);
  assert.match(runtime, /tab==='summary'/);
});

test('E3: formularz logowania zachowuje akcje, dostępność i przewijanie', () => {
  const start = runtime.indexOf('if (CENTRAL_API_ENABLED && (!cloudUser || !cloudReady) && !guestMode) {');
  const end = runtime.indexOf('if (!ready) {', start);
  assert.ok(start >= 0 && end > start);
  const form = runtime.slice(start, end);
  for (const pattern of [
    /<SafeAreaView style=\{S\.container\}>/,
    /<KeyboardAvoidingView[^>]*behavior=\{Platform\.OS==='web'\?undefined:'padding'\}/,
    /<ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle=\{\{flexGrow:1,/,
    /<View testID="login-card" style=\{S\.loginCard\}>/,
    /accessibilityLabel="E-mail" value=\{authEmail\} onChangeText=\{setAuthEmail\}/,
    /accessibilityLabel="Hasło" value=\{authPassword\} onChangeText=\{setAuthPassword\} secureTextEntry/,
    /accessibilityRole="checkbox" accessibilityState=\{\{checked:rememberLogin\}\}/,
    /onPress=\{\(\)=>setRememberLogin\(v=>!v\)\}/,
    /disabled=\{!cloudReady\|\|authBusy\|\|rangeLogoutPending\} accessibilityState=\{\{disabled:!cloudReady\|\|authBusy\|\|rangeLogoutPending\}\} onPress=\{cloudLogin\}/,
    /authBusy\?'LOGOWANIE…':'ZALOGUJ SIĘ'/,
    /disabled=\{!cloudReady\|\|authBusy\|\|rangeLogoutPending\} accessibilityState=\{\{disabled:!cloudReady\|\|authBusy\|\|rangeLogoutPending\}\} onPress=\{cloudRegister\}/,
    /accessibilityRole="button" disabled=\{!cloudReady\|\|authBusy\|\|rangeLogoutPending\} accessibilityState=\{\{disabled:!cloudReady\|\|authBusy\|\|rangeLogoutPending\}\}[^>]*onPress=\{enterGuestMode\}/,
    /\{!!cloudError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"/,
    /\{!!localStorageError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"/,
    /<\/ScrollView><\/KeyboardAvoidingView><\/SafeAreaView>/,
  ]) assert.match(form, pattern);
  // All three actions must independently reject stale or unready sessions,
  // not merely appear disabled in the rendered form.
  assert.match(runtime,/const authScreenCurrent=\(\)=>cloudReady&&cloudReadyRef\.current&&!authBusyRef\.current&&\s*!rangeLogoutPendingRef\.current&&reportIdentityRef\.current===null&&\s*\(reportIdentityRef\.durationGeneration\?\?0\)===authScreenGeneration&&\s*\(rangeLogoutPendingRef\.durationGeneration\?\?0\)===authLogoutGeneration;/);
  assert.match(runtime,/const cloudLogin = async \(\) => \{\s*if\(!authScreenCurrent\(\)\|\|guestModeRef\.current\)return;/);
  assert.match(runtime,/const cloudRegister = async \(\) => \{\s*if\(!authScreenCurrent\(\)\|\|guestModeRef\.current\)return;/);
  assert.match(runtime,/const enterGuestMode=\(\)=>\{\s*if\(!authScreenCurrent\(\)\|\|guestModeRef\.current\)return;/);
  const card = runtime.match(/loginCard:\{([^}]+)\}/)?.[1];
  assert.ok(card && card.includes("width:'100%'") && card.includes('maxWidth:480'));
  assert.match(card, /flexShrink:0/);
  assert.doesNotMatch(card, /maxHeight|S\.modal\b/);
  assert.match(runtime, /modal:\{\.\.\.modalSurface,maxHeight:'88%'\}/);
});

test('E3: komunikaty widoku głównego i filtry rozliczeń', () => {
  const main = runtime.slice(runtime.lastIndexOf('  if (!ready) {'), runtime.indexOf('<View style={S.webNav}>'));
  for (const label of ['Ładowanie danych…', 'Odczytano aktualizację grafiku z serwera', 'W tym tygodniu nie ma przypisanych', '{localStorageError}', '{cloudError}']) {
    const line = main.split('\n').find(row => row.includes(label));
    assert.ok(line?.includes('accessibilityLiveRegion="polite"'), label);
    if (label.startsWith('{')) assert.match(line, /accessibilityRole="alert"/);
  }
  assert.ok(main.includes("tab==='grafik' || !String(cloudError).includes('REVISION_CONFLICT')"));
  const filters = main.slice(main.indexOf("{cloudRole==='admin' && <View"), main.indexOf('{selectedSummaryKeys.map'));
  for (const value of ["'all'", 'key']) {
    const button = filters.split('\n').find(row => row.includes('setSummaryPerson(' + value + ')'));
    assert.ok(button?.includes('accessibilityState={{selected:summaryPerson===' + value + '}}'));
    assert.match(button, /accessibilityRole="button"/);
    assert.match(button, /S\.summaryFilter/);
  }
  assert.match(runtime, /row:\{flexDirection:'row',gap:8,flexWrap:'wrap'/);
  assert.match(runtime, /summaryFilter:\{maxWidth:'100%',marginRight:0,minHeight:48/);
});
