import test from 'node:test';
import assert from 'node:assert/strict';
import {compactWarehouse,parseReportDurationMinutes,formatReportDuration,parseHM,getLastReportForStatus} from '../reportHelpers.js';

test('compactWarehouse preserves the existing whitespace removal and uppercase behavior',()=>{
  assert.equal(compactWarehouse('  glp   b '),'GLPB');
  assert.equal(compactWarehouse('PNT A'),'PNTA');
  assert.equal(compactWarehouse(null),'');
});

test('parseReportDurationMinutes handles hours, decimal hours and minutes',()=>{
  assert.equal(parseReportDurationMinutes('2 h 15 min'),135);
  assert.equal(parseReportDurationMinutes('1,5 h'),90);
  assert.equal(parseReportDurationMinutes('45 min'),45);
  assert.equal(parseReportDurationMinutes('0 h'),0);
  assert.equal(parseReportDurationMinutes(''),0);
});

test('formatReportDuration keeps Polish report duration formatting',()=>{
  assert.equal(formatReportDuration(135),'2 h 15 min');
  assert.equal(formatReportDuration(120),'2 h');
  assert.equal(formatReportDuration(45),'45 min');
  assert.equal(formatReportDuration(-5),'0 min');
  assert.equal(formatReportDuration('invalid'),'0 min');
});

test('parseHM converts valid 24-hour clock values and rejects malformed input',()=>{
  assert.equal(parseHM('00:00'),0);
  assert.equal(parseHM('9:05'),545);
  assert.equal(parseHM('23:59'),1439);
  assert.equal(parseHM('24:00'),1440);
  assert.equal(parseHM('9:5'),0);
  assert.equal(parseHM('abc'),0);
  assert.equal(parseHM(null),0);
});

test('getLastReportForStatus filters by person and selects the newest matching report', () => {
  const history = [
    {id:'old',status:'W drodze',person:'P',createdAt:'2026-12-15T08:00:00.000Z'},
    {id:'other',status:'W drodze',person:'M',createdAt:'2026-12-16T10:00:00.000Z'},
    {id:'shared',status:'W drodze',createdAt:'2026-12-16T09:00:00.000Z'},
    {id:'new',status:'W drodze',person:'P',createdAt:'2026-12-16T11:00:00.000Z'},
    {id:'wrong-status',status:'Załadunek',person:'P',createdAt:'2026-12-16T12:00:00.000Z'}
  ];
  assert.equal(getLastReportForStatus(history,'W drodze','P')?.id,'new');
  assert.equal(getLastReportForStatus(history,'W drodze','M')?.id,'other');
  assert.equal(getLastReportForStatus(history,'Nieznany','P'),null);
  assert.equal(getLastReportForStatus(null,'W drodze','P'),null);
});

test('getLastReportForStatus does not mutate the stored history order', () => {
  const history = [
    {id:'older',status:'W drodze',person:'P',createdAt:'2026-12-15T08:00:00.000Z'},
    {id:'newer',status:'W drodze',person:'P',createdAt:'2026-12-16T08:00:00.000Z'}
  ];
  const originalOrder = history.map(report => report.id);
  assert.equal(getLastReportForStatus(history,'W drodze','P')?.id,'newer');
  assert.deepEqual(history.map(report => report.id),originalOrder);
});

test('getLastReportForStatus uses a shared report when no person-specific report exists', () => {
  const history = [
    {id:'shared',status:'Załadunek',createdAt:'2026-12-16T09:00:00.000Z'},
    {id:'other-person',status:'Załadunek',person:'M',createdAt:'2026-12-16T10:00:00.000Z'}
  ];
  assert.equal(getLastReportForStatus(history,'Załadunek','P')?.id,'shared');
});
