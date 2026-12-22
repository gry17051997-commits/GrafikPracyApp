import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyWeek} from '../scheduleHelpers.js';
import {readWidget, handleWidgetTask} from '../widgetData.js';

const now = new Date(2026, 11, 21, 1, 0).getTime(); // Poniedziałek, czas lokalny
const employee = {uid:'u1', role:'employee', personKey:'P', disabled:false};
const report = {uid:'u1', person:'P', status:'Rozładunek', warehouse:'SP3', ramp:'3',
  durationMinutes:30, createdAt:new Date(now - 600000).toISOString(), text:'prywatny tekst'};
const vehicle = {id:'v1', registration:'ABC123', latitude:51.555, longitude:19.444,
  observed_at:new Date(now - 30000).toISOString(), received_at:new Date(now).toISOString()};

function fixture() {
  const state = {myPerson:'P', pinEnabled:false, hours:12, reportHistory:[report],
    times:{12:{s1:'06:00', e1:'18:00', s2:'18:00', e2:'06:00'}},
    weeks:{'2026-12-14':emptyWeek(), '2026-12-21':emptyWeek(), '2026-12-28':emptyWeek()}};
  const source = {
    getState:async () => state, getToken:async () => 'session',
    getUser:async () => employee, getVehicle:async () => vehicle,
  };
  return {state,source,read:(name,at=now) => readWidget(name,source,at)};
}

test('zmiana nocna z poprzedniego tygodnia, koniec wyłączny i ręczna godzina', async () => {
  const {state,read} = fixture();
  Object.assign(state.weeks['2026-12-14'][6].shifts[1], {person:'P',warehouse:'DC2',endTime:'02:15'});
  assert.deepEqual(await read('GrafikTeraz'), {
    person:'Moja zmiana', warehouse:'DC2', time:'18:00–02:15', remaining:'1 h 15 min'
  });
  assert.deepEqual(await read('GrafikTeraz',now+75*60000), {});
});

test('pomija cudzą zmianę, uwzględnia konfigurację następnego tygodnia i datę', async () => {
  const {state,read} = fixture();
  Object.assign(state.weeks['2026-12-14'][6].shifts[1], {person:'M',warehouse:'obcy'});
  state.weekConfigs = {'2026-12-28':{times:{s1:'07:00', e1:'17:00'}}};
  Object.assign(state.weeks['2026-12-28'][0].shifts[0],{person:'P',startTime:'08:15'});
  const data = await read('GrafikTeraz');
  assert.equal(data.person,'Następna zmiana');
  assert.equal(data.time,'28.12 08:15–17:00');
  assert.equal(data.warehouse,'PNT B');
});

test('błędna godzina i uszkodzony dzień nie tworzą sztucznej zmiany', async () => {
  const {state,read} = fixture();
  state.weeks['2026-12-21'][1] = null;
  Object.assign(state.weeks['2026-12-21'][0].shifts[0],{person:'P',startTime:'24:60'});
  assert.deepEqual(await read('GrafikTeraz'),{});
});

test('raport wymaga zgodności uid i osoby, pomija przyszłe i niekompletne wpisy', async () => {
  const {state,read} = fixture();
  for (const patch of [{uid:'u2'}, {person:'M'}, {person:null}, {uid:null}, {createdAt:now+1}, {createdAt:'?'}]) {
    state.reportHistory.unshift({...report, createdAt:now, status:'obcy', ...patch});
  }
  assert.deepEqual(await read('GrafikRaport'),{
    status:'Rozładunek',detail:'SP3 · R3',time:'00:50',duration:'40 min'
  });
  state.reportsEnabled = false;
  assert.deepEqual(await read('GrafikRaport'),{});
});

test('bez zweryfikowanego pracownika lub przy PIN nie ujawnia danych', async () => {
  for (const user of [null, {...employee,uid:''}, {...employee,personKey:'M'}, {...employee,disabled:true},
    {...employee,role:'guest'}, {...employee,role:'locator'}, {...employee,role:'admin'}]) {
    const {source,read} = fixture();
    source.getUser = async () => user;
    assert.ok((await read('GrafikRaport')).message);
  }
  for (const patch of [{pinEnabled:undefined}, {pinEnabled:true}, {myPerson:null}, {customPeople:{P:{archived:true}}}]) {
    const {state,source,read} = fixture();
    Object.assign(state,patch);
    let requests = 0;
    source.getVehicle = async () => { requests++; return vehicle; };
    for (const name of ['GrafikAuto','GrafikTeraz','GrafikRaport']) assert.ok((await read(name)).message);
    assert.equal(requests,0);
  }
});

test('po wylogowaniu i zmianie konta podczas odczytu widoczny jest tylko komunikat', async () => {
  for (const initial of [null,'old']) {
    const {source,read} = fixture();
    let token = initial;
    source.getToken = async () => token;
    source.getVehicle = async () => { token='new'; return vehicle; };
    const result = await read('GrafikAuto');
    assert.deepEqual(Object.keys(result),['message']);
    if (!initial) assert.equal(token,null);
  }
});

test('brak sieci, uszkodzony zapis lub błąd sesji nie wyświetla zawartości błędu', async () => {
  for (const method of ['getToken','getVehicle','getUser','getState']) {
    const {source,read} = fixture();
    source[method] = async () => {throw Error('sekret');};
    const data = await read('GrafikAuto');
    assert.deepEqual(Object.keys(data),['message']);
    assert.doesNotMatch(data.message,/sekret/);
  }
});

test('GPS wyłącznie z przypisanego auta, bez współrzędnych, wiek według pomiaru', async () => {
  const {source,state,read} = fixture();
  state.vehicleRegistration = 'obce auto';
  assert.deepEqual(await read('GrafikAuto'),{
    vehicle:'ABC123',status:'Aktualna pozycja GPS',updated:'Pomiar 21.12 00:59'
  });
  source.getVehicle = async () => ({...vehicle, observed_at:now-180000});
  assert.equal((await read('GrafikAuto')).status,'Aktualna pozycja GPS');
  source.getVehicle = async () => ({...vehicle, observed_at:now-180001});
  assert.equal((await read('GrafikAuto')).status,'Nieaktualna pozycja GPS');
  source.getVehicle = async () => null;
  assert.deepEqual(await read('GrafikAuto'),{status:'Brak przypisanego auta'});
});

test('brak pomiaru, niedozwolone współrzędne i przyszły czas nie oznaczają aktywnego GPS', async () => {
  const {source,read} = fixture();
  for (const patch of [{latitude:null},{longitude:''},{latitude:91},{longitude:181},{observed_at:now+1},{observed_at:null}]) {
    source.getVehicle = async () => ({...vehicle,...patch});
    assert.equal((await read('GrafikAuto')).status,'Brak pomiaru GPS');
  }
});

test('usunięcie, nieznana akcja i nieznany widget nie czytają stanu i nie renderują', async () => {
  let calls = 0;
  const unexpected = () => { calls++; };
  for (const [widgetName,widgetAction] of [['GrafikAuto','WIDGET_DELETED'],['GrafikAuto','?'],['constructor','WIDGET_UPDATE']]) {
    await handleWidgetTask({widgetInfo:{widgetName},widgetAction},unexpected,unexpected);
  }
  assert.equal(calls,0);
});

test('dodanie, zmiana rozmiaru i aktualizacja renderują raz dla właściwego widżetu', async () => {
  for (const widgetAction of ['WIDGET_ADDED','WIDGET_RESIZED','WIDGET_UPDATE']) {
    const draws = [];
    await handleWidgetTask({widgetInfo:{widgetName:'GrafikTeraz'},widgetAction},
      async name => ({person:name}), (...args) => draws.push(args));
    assert.deepEqual(draws,[['GrafikTeraz',{person:'GrafikTeraz'}]]);
  }
});

test('zmiana zaczyna się dokładnie o wyznaczonej porze, bez odczytu GPS', async () => {
  const {source,state,read} = fixture();
  state.weeks['2026-12-21'][0].shifts[0].person = 'P';
  let requests = 0;
  source.getVehicle = async () => {requests++; return vehicle;};
  const start = new Date(2026,11,21,6,0).getTime();
  assert.equal((await read('GrafikTeraz',start-1)).remaining,'za 1 min');
  assert.equal((await read('GrafikTeraz',start)).remaining,'12 h');
  assert.equal(requests,0);
});

test('pusty grafik, brak raportu i brak zapisu zachowują neutralny widok', async () => {
  const {state,source,read} = fixture();
  state.reportHistory = [{...report,uid:null}];
  state.weeks = null;
  assert.deepEqual(await read('GrafikRaport'),{});
  assert.deepEqual(await read('GrafikTeraz'),{});
  source.getState = async () => null;
  assert.deepEqual(Object.keys(await read('GrafikAuto')),['message']);
});
