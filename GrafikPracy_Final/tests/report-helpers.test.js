import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHM,compactWarehouse,parseReportDurationMinutes,formatReportDuration,getLastReportForStatus} from '../reportHelpers.js';

test('parseHM preserves current report time parsing behavior', () => {
  assert.equal(parseHM('06:30'),390);
  assert.equal(parseHM('6:05'),365);
  assert.equal(parseHM('25:90'),1590);
  assert.equal(parseHM('6:5'),0);
  assert.equal(parseHM(null),0);
});

test('compactWarehouse removes whitespace and normalizes case', () => {
  assert.equal(compactWarehouse('  glp  b  '),'GLPB');
  assert.equal(compactWarehouse('PNT A'),'PNTA');
  assert.equal(compactWarehouse(null),'');
});

test('parseReportDurationMinutes handles hours, decimal hours and minutes', () => {
  assert.equal(parseReportDurationMinutes('1 h'),60);
  assert.equal(parseReportDurationMinutes('1,5 h'),90);
  assert.equal(parseReportDurationMinutes('2 h 15 min'),135);
  assert.equal(parseReportDurationMinutes('45 min'),45);
  assert.equal(parseReportDurationMinutes('brak'),0);
  assert.equal(parseReportDurationMinutes(null),0);
});

test('formatReportDuration keeps Polish report labels and rounds input', () => {
  assert.equal(formatReportDuration(0),'0 min');
  assert.equal(formatReportDuration(60),'1 h');
  assert.equal(formatReportDuration(75),'1 h 15 min');
  assert.equal(formatReportDuration(119.6),'2 h');
  assert.equal(formatReportDuration(-5),'0 min');
});

test('getLastReportForStatus filters by person and selects newest report', () => {
  const history=[
    {id:'old',status:'W drodze',person:'P',createdAt:'2026-12-15T08:00:00.000Z'},
    {id:'other',status:'W drodze',person:'M',createdAt:'2026-12-16T10:00:00.000Z'},
    {id:'shared',status:'W drodze',createdAt:'2026-12-16T09:00:00.000Z'},
    {id:'new',status:'W drodze',person:'P',createdAt:'2026-12-16T11:00:00.000Z'},
    {id:'wrong-status',status:'Załadunek',person:'P',createdAt:'2026-12-16T12:00:00.000Z'}
  ];
  assert.equal(getLastReportForStatus(history,'W drodze','P')?.id,'new');
  assert.equal(getLastReportForStatus(history,'W drodze','M')?.id,'other');
  assert.equal(getLastReportForStatus(history,'Nieznany','P'),null);
});
