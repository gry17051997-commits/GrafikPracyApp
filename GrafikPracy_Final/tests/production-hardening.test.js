import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_WAREHOUSE_GEO, WAREHOUSE_MAP_LINKS, getWarehouseLocations, findNearestWarehouse, getTripWarehouseRoute, validateWarehouseBoundary, warehouseBoundariesOverlap} from '../warehouseLocations.js';
import {resolveGpsDriverAssignment} from '../../backend/gpsDriverAssignment.js';
import {normalizeRecoveryBalances, normalizeRecoveryLedger} from '../recoveryLedger.js';
import {buildTrips} from '../../backend/tripHistory.js';
import {validateWarehouseGeoPayload} from '../../backend/warehouseZoneValidation.js';
import {
  canAssignPersonToDay,
  maxAdditionalAssignments,
  buildWeekDocument,
  isValidWeekId,
  isValidWeekIdMap,
  isValidScheduleWeekMap,
  isValidScheduleConditions,
  serverTimestampMillis,
  addHourEpoch
} from '../scheduleEngine.js';

test('24h disabled blocks a second shift for the same person', () => {
  const day = [{person:'P'}, {person:null}];
  assert.equal(canAssignPersonToDay(day,'P',false), false);
  assert.equal(canAssignPersonToDay(day,'M',false), true);
});

test('24h enabled allows the same person on both shifts', () => {
  const day = [{person:'P'}, {person:null}];
  assert.equal(canAssignPersonToDay(day,'P',true), true);
});

test('24h mode does not bypass an unrelated empty-slot restriction', () => {
  const day = [{person:'M'}, {person:null}];
  assert.equal(canAssignPersonToDay(day,'P',true), true);
});

test('24h capacity counts both shifts per day only when explicitly enabled', () => {
  const slots = Array.from({length:7},(_,dayIndex)=>[
    {dayIndex,shiftIndex:0},
    {dayIndex,shiftIndex:1}
  ]).flat();
  const isAvailable = () => true;

  assert.equal(maxAdditionalAssignments(slots,false,isAvailable),7);
  assert.equal(maxAdditionalAssignments(slots,true,isAvailable),14);
});

test('week documents are isolated by weekId', () => {
  const weekA = buildWeekDocument('2026-09-28', [{dayIndex:0,shifts:[{person:'P'}]}], {hours:10});
  const weekB = buildWeekDocument('2026-10-05', [{dayIndex:0,shifts:[{person:'M'}]}], {hours:12});

  assert.equal(weekA.weekId, '2026-09-28');
  assert.equal(weekB.weekId, '2026-10-05');
  assert.notDeepEqual(weekA.week, weekB.week);
  assert.equal(Object.hasOwn(weekA, 'weeks'), false);
  assert.equal(Object.hasOwn(weekB, 'weeks'), false);
});

test('backup schedule validation rejects malformed week shapes and unknown assignees', () => {
  const emptyWeek = Array.from({length:7},(_,dayIndex)=>({
    dayIndex,
    shifts:[{person:null},{person:null}]
  }));
  assert.equal(isValidScheduleWeekMap({}), true);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':emptyWeek}), true);
  assert.equal(isValidScheduleWeekMap({'bad-week':emptyWeek}), false);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':emptyWeek.slice(1)}), false);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':[
    {...emptyWeek[0],shifts:[{person:'admin'},{person:null}]},
    ...emptyWeek.slice(1)
  ]}), false);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':[
    {...emptyWeek[0],dayIndex:1},
    ...emptyWeek.slice(1)
  ]}), false);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':[
    {...emptyWeek[0],shifts:[{person:null,shift:2},{person:null,shift:1}]},
    ...emptyWeek.slice(1)
  ]}), false);
});

test('backup validation rejects unsafe or contradictory generator condition shapes', () => {
  assert.equal(isValidScheduleConditions([
    {type:'must',person:'L',dayIndex:6,shift:2},
    {type:'count',person:'P',value:'8'},
    {type:'off',person:null}
  ]), true);
  assert.equal(isValidScheduleConditions([{type:'must',person:'admin',dayIndex:0,shift:1}]), false);
  assert.equal(isValidScheduleConditions([{type:'must',person:'P',dayIndex:7,shift:1}]), false);
  assert.equal(isValidScheduleConditions([{type:'forbid',person:'P',dayIndex:0}]), false);
  assert.equal(isValidScheduleConditions([{type:'count',person:'P',value:15}]), false);
  assert.equal(isValidScheduleConditions([{type:'unknown',person:'P'}]), false);
});


test('additional employees are accepted in schedules and generator conditions', () => {
  const week = Array.from({length:7},(_,dayIndex)=>({
    dayIndex,
    shifts:[
      {person:dayIndex===0?'E_jan123':null},
      {person:null}
    ]
  }));
  assert.equal(isValidScheduleWeekMap({'2026-11-23':week}),true);
  assert.equal(isValidScheduleConditions([
    {type:'count',person:'E_jan123',value:4},
    {type:'must',person:'E_jan123',dayIndex:0,shift:1}
  ]),true);
  assert.equal(isValidScheduleWeekMap({'2026-11-23':[
    {...week[0],shifts:[{person:'not-a-person-key'},{person:null}]},
    ...week.slice(1)
  ]}),false);
});

test('weekly time editor updates only the selected week configuration without regenerating shifts', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const start = app.indexOf('const changeWeekTimes = () => {');
  const end = app.indexOf('// Zmiana magazynu tygodnia', start);
  assert.ok(start >= 0 && end > start);
  const handler = app.slice(start, end);
  assert.match(handler, /setWeekConfigs\(prev=>/);
  assert.match(handler, /times:next/);
  assert.doesNotMatch(handler, /regenerate\(/);
  assert.match(app, /Paweł Błoński/);
  assert.match(app, /Mateusz Liber/);
  assert.match(app, /Łukasz Kołodziej/);
  assert.match(app, /DODAJ PRACOWNIKA/);
});

test('invalid week identifiers are rejected before persistence', () => {
  assert.throws(
    () => buildWeekDocument('main', [], {}),
    /Invalid weekId/
  );
});

test('week identifiers and backup week maps reject impossible calendar dates', () => {
  assert.equal(isValidWeekId('2026-09-28'), true);
  assert.equal(isValidWeekId('2026-02-30'), false);
  assert.equal(isValidWeekId('2026-13-01'), false);
  assert.equal(isValidWeekIdMap({'2026-09-28':{hours:10}}), true);
  assert.equal(isValidWeekIdMap({'2026-02-30':{hours:10}}), false);
});

test('Central API timestamps use server time', () => {
  const timestamp = {toMillis: () => 1234567890};
  assert.equal(serverTimestampMillis(timestamp),1234567890);
  assert.equal(serverTimestampMillis(123),123);
  assert.equal(serverTimestampMillis(undefined),0);
});

test('hourly notification stepping uses absolute epoch time', () => {
  const start = Date.UTC(2026, 9, 25, 0, 30);
  assert.equal(addHourEpoch(start) - start, 3600000);
  assert.equal(addHourEpoch(addHourEpoch(start)) - start, 7200000);
});

test('hourly stepping is independent of local DST transitions', () => {
  const before = Date.UTC(2026, 9, 25, 0, 30);
  const after = addHourEpoch(before);
  assert.equal(after - before, 3600000);
});

test('week payload cannot accidentally carry the complete multi-week state', () => {
  const payload = buildWeekDocument(
    '2026-09-28',
    [{dayIndex:0,shifts:[{person:'P'}]}],
    {hours:12,rotation:'P'}
  );
  assert.deepEqual(Object.keys(payload).sort(), ['config','week','weekId']);
});

test('runtime dashboards do not use interval-driven React tickers', async () => {
  const fs = await import('node:fs/promises');
  const paths = [
    '../Dashboard.js',
    '../NowDashboard.js',
    '../LiveLocationDashboard.js'
  ];
  for (const relative of paths) {
    const source = await fs.readFile(new URL(relative, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /setInterval\s*\(/);
    assert.match(source, /useSecondTicker\(/);
  }
});

test('shared ticker uses requestAnimationFrame and cancels on unmount', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../hooks/useSecondTicker.js', import.meta.url), 'utf8');
  assert.match(source, /requestAnimationFrame\(/);
  assert.match(source, /cancelAnimationFrame\(/);
});

test('schedule cloud persistence sends dirty slot patches with base values to the atomic API', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const client = await fs.readFile(new URL('../apiClient.js', import.meta.url), 'utf8');
  const backend = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const blockStart = app.indexOf('const commitMainWeek=async');
  const blockEnd = app.indexOf('const setWeek = updater',blockStart);
  assert.ok(blockStart >= 0 && blockEnd > blockStart);
  const block=app.slice(blockStart,blockEnd);
  assert.match(block,/confirmedMainPatch\(prior,candidate,priorConfig/);
  assert.match(block,/await freshMainAvailability/);
  assert.match(block,/await session\.patchMain\(key,patch\)/);
  assert.ok(block.indexOf('await session.patchMain')<block.indexOf('setWeeks(prev=>'));
  assert.match(block,/SCHEDULE_SAVE_RESPONSE_INCOMPLETE/);
  assert.match(client,/patchMain:\(weekId,body\)=>request/);
  assert.match(client, /apiPatchSchedule\(w,p\)/);
  assert.match(backend, /app\.patch\('\/api\/schedules\/:weekId\/patch'/);
  assert.match(backend, /FOR UPDATE/);
  assert.match(backend, /SCHEDULE_FIELD_CONFLICT/);
  assert.match(backend, /createUserRateLimiter/);
  assert.match(backend, /scheduleWriteLimit/);
  assert.match(backend, /proposalWriteLimit/);
  assert.match(backend, /await client\.query\('COMMIT'\)/);
  assert.doesNotMatch(block, /runTransaction\(db, async tx =>/);
});

test('proposal approval updates schedule slots and proposal status in one PostgreSQL transaction', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const client = await fs.readFile(new URL('../apiClient.js', import.meta.url), 'utf8');
  const backend = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.match(app, /await session\.approve\(proposal\.id/);
  assert.match(app, /await apiRejectProposal\(id\)/);
  assert.match(client, /apiApproveProposal\(id,p\)/);
  assert.match(client, /apiRejectProposal\(id\)/);
  assert.match(backend, /app\.post\('\/api\/proposals\/:proposalId\/approve'/);
  assert.match(backend, /app\.post\('\/api\/proposals\/:proposalId\/reject'/);
  assert.match(backend, /PROPOSAL_STALE/);
  assert.match(backend, /PROPOSAL_NOT_PENDING/);
});

test('atomic schedule API parses real ISO week identifiers and keeps config baseline after save', async () => {
  const fs = await import('node:fs/promises');
  const backend = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.ok(backend.includes(String.raw`match(/^(\d{4})-(\d{2})-(\d{2})$/)`));
  assert.ok(!backend.includes(String.raw`match(/^(\\d`));
  assert.match(app, /remoteWeekConfigByWeekRef\.current\[key\]=server\.config\?\?null/);
});

test('schedule listener ignores optimistic local snapshots and hydrates flat shift maps', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(source, /includeMetadataChanges:true/);
  assert.match(source, /hasPendingWrites/);
  assert.match(source, /shiftMapToWeek/);
  assert.match(source, /weekToShiftMap/);
});

test('GPS stop failures prevent logout/reset from clearing its local assignment', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const stopStart = service.indexOf('export async function stopVehicleLocationTracking()');
  const stopEnd = service.indexOf('export async function ensureVehicleLocationTracking()', stopStart);
  const stopBlock = service.slice(stopStart, stopEnd);
  assert.match(stopBlock, /await Location\.stopLocationUpdatesAsync\(LOCATION_TASK_NAME\)/);
  assert.doesNotMatch(stopBlock, /catch\s*\(/);

  const resetStart = app.indexOf('const resetAll = () => {');
  const resetEnd = app.indexOf('const buildBackupPayload =', resetStart);
  const resetBlock = app.slice(resetStart, resetEnd);
  assert.match(resetBlock, /await stopVehicleLocationTracking\(\)/);
  assert.match(resetBlock, /await cancelReportNotifications\(\)/);
  assert.match(resetBlock, /Nie udało się bezpiecznie zatrzymać GPS lub powiadomień/);
  assert.match(resetBlock, /return;/);
  const cancelStart = app.indexOf('const cancelReportNotifications = async () => {');
  const cancelEnd = app.indexOf('const scheduleReportNotifications = async () => {', cancelStart);
  const cancelBlock = app.slice(cancelStart, cancelEnd);
  assert.match(cancelBlock, /if \(Platform\.OS !== 'web'\)/);
  assert.match(cancelBlock, /AsyncStorage\.removeItem\(REPORT_NOTIFICATION_IDS_KEY\)/);
});

test('local schedule persistence is serialized and surfaces storage failures', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(source, /const localSaveQueueRef = useRef\(Promise\.resolve\(\)\)/);
  assert.match(source, /localSaveQueueRef\.current = localSaveQueueRef\.current\s*\.then\(\(\) => AsyncStorage\.setItem\(KEY,JSON\.stringify\(persisted\)\)\)/);
  assert.match(source, /console\.error\('Nie udało się zapisać lokalnego grafiku:', error\)/);
  assert.match(source, /setLocalStorageError\('Nie udało się zapisać grafiku na tym urządzeniu\.'\)/);
  assert.match(source, /⚠️ \{localStorageError\}/);
});

test('shared generator settings and recovery ledger persist through the central API store', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app,/from '\.\/apiClient'/);
  assert.ok(app.includes("setDoc(doc(db,'settings','main')"));
  assert.doesNotMatch(app,/from ['"]firebase\/firestore/);
});

test('GPS dashboards use the central API instead of Firestore', () => {
  const dashboard = fs.readFileSync(new URL('../LiveLocationDashboard.js', import.meta.url), 'utf8');
  const now = fs.readFileSync(new URL('../NowDashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard,/from '\.\/apiClient'/);
  assert.match(now,/from '\.\/apiClient'/);
  assert.doesNotMatch(dashboard,/firebase\/firestore/);
  assert.doesNotMatch(now,/firebase\/firestore/);
});

test('GPS tracking requires a central device assignment and persists segmented samples before sending', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(service, /const getDeviceAssignment=async token=>/);
  assert.ok(service.includes("fetch(API_BASE_URL+'/gps/device'"));
  assert.ok(service.includes("if(!assignment?.vehicleId)return null;"));
  assert.ok(service.includes("if(!assignment?.vehicleId)return {ok:false,reason:'device-not-assigned'};"));
  assert.ok(service.includes('apiPostGps(item,deviceToken)'));
  assert.ok(service.includes('createGpsQueuePayload(location)'));
  assert.match(service, /getLocationQueueSegments/);
  assert.ok(service.includes('appendGpsQueueSegment(state.segments,payload)'));
  assert.ok(service.includes('normalizeVehicleId(assignment.vehicleId)'));
  const enqueue=service.indexOf('await persistLocationQueueSegments(appended.segments,state.segments)');
  const flush=service.indexOf('await flushLocationQueueInternal(cfg,deviceToken)',enqueue);
  const send=service.indexOf('result=await apiPostGps(item,deviceToken)');
  const ack=service.indexOf('removeGpsQueueSegmentItem(state.segments,item.pointId)',send);
  const persistAck=service.indexOf('await persistLocationQueueSegments(removed.segments,state.segments)',ack);
  assert.ok(enqueue>=0&&flush>enqueue);
  assert.ok(send>=0&&ack>send&&persistAck>ack);
  assert.doesNotMatch(service, /gpsQueueDroppedCount|slice\\(dropped\\)/);
});
test('fleet assignment UI uses locator uid consistently', async () => {
  const fs = await import('node:fs/promises');
  const panel = await fs.readFile(new URL('../AdminFleetPanel.js', import.meta.url), 'utf8');
  assert.match(panel, /if\(!v\?\.id\|\|!p\?\.id\|\|!u\?\.uid\)/);
  assert.match(panel, /userId:u\.uid/);
  assert.match(panel, /a\.user_id===u\.uid/);
assert.ok(panel.includes('users.filter(u=>u.role===\'locator\').map(u=><TouchableOpacity key={u.id}'));
});
test('App.js stays a thin wrapper and cannot substitute static runtime fixtures', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../App.js', import.meta.url), 'utf8');
  assert.match(app, /import AppRuntime from '\.\/AppRuntime'/);
assert.ok(app.includes('return <CrashBoundary><AppRuntime /></CrashBoundary>;'));
  assert.doesNotMatch(app, /export const/);
});

test('admin account controls use the central API and never Firebase Auth or Functions', () => {
  const service = fs.readFileSync(new URL('../AdminUserService.js', import.meta.url), 'utf8');
  assert.match(service, /api\('\/users'/);
  assert.match(service, /api\('\/users\/'\+encodeURIComponent\(uid\)/);
  assert.doesNotMatch(service,/firebase\/auth/);
  assert.doesNotMatch(service,/httpsCallable|callable\(/);
});

test('admin role switching clears incompatible employee assignment in the UI', async () => {
  const panel = fs.readFileSync(new URL('../AdminUsersPanel.js', import.meta.url), 'utf8');
  assert.match(panel, /role==='employee'\?f\.personKey:''/);
  assert.ok(panel.includes("personKey:u.role==='employee'?(u.personKey||''):''"));
  assert.match(panel, /ARCHIWIZUJ/);
  assert.match(panel, /disableUserWithoutFunctions\(u.uid\)/);
});



test('central API configuration is enabled and Firebase packages are absent', () => {
  const config = fs.readFileSync(new URL('../firebaseConfig.js', import.meta.url), 'utf8');
  const lock = fs.readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8');
  assert.match(config, /CENTRAL_API_ENABLED\s*=\s*true/);
  assert.doesNotMatch(config, /firebase\/firestore|firebase\/auth/);
  assert.doesNotMatch(lock, /"node_modules\/firebase"/);
});

test('central backend protects document writes with revision checks', () => {
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.match(server, /expectedRevision/);
  assert.match(server, /REVISION_CONFLICT/);
  assert.match(server, /AND revision=\$5 RETURNING \*/);
});

test('central backend supports administrator removal of GPS phones', () => {
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.match(server, /app\.delete\('\/api\/phones\/:id',auth,admin/);
  assert.match(server, /PHONE_NOT_FOUND/);
});

test('central document store rejects arbitrary collection names', () => {
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.match(server, /STORE_COLLECTIONS=new Set/);
  assert.match(server, /!STORE_COLLECTIONS\.has\(name\)/);
});

test('Android GPS mini map uses Leaflet and the same OpenStreetMap tiles as the working live map', async () => {
  const fs = await import('node:fs/promises');
  const dashboard = await fs.readFile(new URL('../NowDashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard, /const MINI_MAP_HTML=/);
  assert.match(dashboard, /tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png/);
  assert.match(dashboard, /window\.updateMiniMapPoint=function/);
  assert.match(dashboard, /window\.setMiniMapSize=function/);
  assert.match(dashboard, /source=\{\{html:MINI_MAP_HTML,baseUrl:'https:\/\/www\.openstreetmap\.org\/'\}\}/);
  assert.match(dashboard, /function FleetVehicleCard\(\{vehicle\}\)/);
  assert.match(dashboard, /key=\{'fleet-map-'/);
  assert.match(dashboard, /fleet\.map\(vehicle=>/);
  assert.match(dashboard, /vehicle\.registration\|\|vehicle\.name/);
  assert.match(dashboard, /window\.updateMiniMapPoint&&window\.updateMiniMapPoint/);
  assert.doesNotMatch(dashboard, /source=\{\{uri:nativeMapUrl\}\}/);
  assert.doesNotMatch(dashboard, /nativeMapUrl/);
});
test('fleet GPS endpoint returns all active vehicles to admin/employee and assigned vehicles to locator', async () => {
  const fs = await import('node:fs/promises');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.get('/api/gps/vehicles'");
  const end = server.indexOf("\n});", start) + 4;
  const route = server.slice(start, end);
  assert.ok(route.includes("'/api/gps/vehicles',auth,gpsReadLimit,gpsReader,"));
  assert.ok(server.includes("role==='locator'||canReadVehicleTelemetry({role,userId:id,personKey:person_key,unlinkedApproved:req.user.unlinked_access_approved})"));
  assert.match(route, /const sql=req\.user\.role==='locator'/);
  assert.match(route, /EXISTS \(SELECT 1 FROM assignments a WHERE a\.vehicle_id=v\.id AND a\.user_id=\$1 AND a\.active=true\)/);
  assert.match(route, /WHERE v\.active=true ORDER BY v\.registration/);
  assert.doesNotMatch(route, /req\.user\.role==='guest'/);
});

test('live GPS map keeps its WebView mounted and updates map data without reloading HTML', async () => {
  const fs = await import('node:fs/promises');
  const dashboard = await fs.readFile(new URL('../LiveLocationDashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard, /key="gps-live-map"/);
  assert.match(dashboard, /source=\{\{html:buildLiveMapHtml\(null,\[\],true,personColors,warehouseGeo\)/);
  assert.match(dashboard, /injectJavaScript\('window\.updateMapData\('/);
  assert.match(dashboard, /window\.updateMapData=function\(json\)/);
  assert.doesNotMatch(dashboard, /key=\{String\(location\.id\|\|location\.registration\)\+'_ '\+/);
});

test('GPS uploads have a finite timeout and always release the timeout timer', () => {
  const source = fs.readFileSync(new URL('../apiClient.js', import.meta.url), 'utf8');
  const start = source.indexOf('export async function apiPostGps(');
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  const block = source.slice(start, end);
  assert.match(block, /new AbortController\(\)/);
  assert.match(block, /setTimeout\(/);
  assert.match(block, /12000/);
  assert.match(block, /controller\.abort\(\)/);
  assert.match(block, /Promise\.race\(\[request,timeout\]\)/);
  assert.match(block, /clearTimeout\(timeoutId\)/);
  assert.match(block, /GPS_API_TIMEOUT/);
});


test('web startup does not call native-only notification or background-task setup', async () => {
  const fs = await import('node:fs/promises');
  const indexSource = await fs.readFile(new URL('../index.js', import.meta.url), 'utf8');
  const locationSource = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(indexSource, /Platform\.OS\s*!==\s*['"]web['"][\s\S]*?Notifications\.setNotificationHandler/);
  assert.match(locationSource, /Platform\.OS\s*!==\s*['"]web['"][\s\S]*?TaskManager\.isTaskDefined/);
});


test('central API client prefixes every endpoint with the backend /api mount', () => {
  const client = fs.readFileSync(new URL('../apiClient.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.ok(client.includes("API_BASE_URL=API_ORIGIN ? API_ORIGIN+'/api' : ''"));
  assert.ok(client.includes("api('/auth/login'"));
  assert.ok(server.includes("app.post('/api/auth/login'"));
});

test('atomic schedule API uses one documents store for legacy and patch routes', async () => {
  const fs = await import('node:fs/promises');
  const backend = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const legacyStart = backend.indexOf("app.get('/api/schedules/:weekId'");
  const legacyEnd = backend.indexOf("function jsonEqual", legacyStart);
  const legacy = backend.slice(legacyStart, legacyEnd);
  assert.match(legacy, /FROM documents WHERE collection_name=\$1 AND doc_id=\$2/);
  assert.match(legacy, /INSERT INTO documents\(collection_name,doc_id,payload/);
  assert.doesNotMatch(legacy, /FROM schedules|INTO schedules/);
  assert.match(backend, /if\(!row&&b\.createIfMissing===true\)/);
  assert.match(backend, /SCHEDULE_NOT_FOUND/);
});

test('schedule conflict refreshes baseline without silently retrying the conflicting edit', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const start=app.indexOf('const commitMainWeek=async'),end=app.indexOf('const setWeek = updater',start),block=app.slice(start,end);
  assert.match(block,/catch\(error\)\{if\(currentCloudUidRef.current===uid\)showMainBlock\(error\);return false;/);
  assert.doesNotMatch(block,/setTimeout|setInterval/);
  assert.equal((block.match(/session\.patchMain\(/g)||[]).length,1);
  assert.ok(block.indexOf('SCHEDULE_SAVE_RESPONSE_INCOMPLETE')<block.indexOf('setWeeks(prev=>'));
  assert.match(app,/No background retry or persisted optimistic main schedule mutations/);
});

test('central API ISO timestamps are parsed and proposal state follows server writes', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const api = await fs.readFile(new URL('../apiClient.js', import.meta.url), 'utf8');
  assert.match(app, /Date\.parse\(savedAt\)/);
  assert.doesNotMatch(app, /latestData\.updatedAt\?\.toMillis\?\(\)\s*\?\?\s*null/);
  assert.match(app, /setProposals\(p=>p\.map\(x=>x\.id===id&&x\.status==='pending'\?\{\.\.\.x,status:'rejected'\}:x\)\)/);
  assert.match(api, /e\.conflicts=Array\.isArray\(data\?\.conflicts\)/);
});


test('schedule listener waits for local AsyncStorage hydration before applying remote weeks', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const listenerStart = app.indexOf("collection(db,'schedules')");
  const effectStart = app.lastIndexOf('useEffect(() => {', listenerStart);
  const effectEnd = app.indexOf('\n  useEffect(() => {', listenerStart);
  assert.ok(listenerStart > effectStart && effectEnd > listenerStart);
  const listener = app.slice(effectStart, effectEnd);
  assert.match(listener, /!ready\s*\|\|\s*!scheduleHydratedRef\.current/);
  assert.match(listener, /\},\[cloudUser,guestMode,cloudRole,ready,globalReadEpoch\]\)/);
  assert.match(app, /scheduleHydratedRef\.current = true;\s*setReady\(true\)/);
});


test('live GPS route map uses hardware WebView and the Leaflet canvas renderer', async () => {
  const fs = await import('node:fs/promises');
  const dashboard = await fs.readFile(new URL('../LiveLocationDashboard.js', import.meta.url), 'utf8');
  const mapStart = dashboard.indexOf('key="gps-live-map"');
  const mapEnd = dashboard.indexOf('/>', mapStart);
  const mapWebView = dashboard.slice(mapStart, mapEnd);
  assert.ok(mapStart >= 0 && mapEnd > mapStart);
  assert.doesNotMatch(mapWebView, /androidLayerType="software"/);
  assert.match(mapWebView, /androidLayerType="hardware"[^>]*nestedScrollEnabled/);
  assert.match(dashboard, /preferCanvas:true/);
  assert.match(dashboard, /renderer=L\.canvas\(\{padding:0\.5\}\)/);
  assert.match(dashboard, /window\.setMapSize=function/);
  assert.match(dashboard, /vehicleChanged=!!d\.vehicleId/);
});

test('live location dashboard can open the selected vehicle in the separate 3gf app', async () => {
  const fs = await import('node:fs/promises');
  const dashboard = await fs.readFile(new URL('../LiveLocationDashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard, /grafikpracy3gf:\/\/vehicle\//);
  assert.match(dashboard, /OTWÓRZ POJAZD W 3GF/);
  assert.match(dashboard, /Linking\.openURL/);
});

test('cloud update banner is an absolute overlay and cannot shift the active dashboard', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app, /cloudUpdated\s*&&\s*!scheduleConfirmation\s*&&\s*!settingsConfirmation\s*&&\s*<View pointerEvents="none" style=\{S\.cloudBannerOverlay\}/);
  assert.match(app, /cloudBannerOverlay:\{position:'absolute',top:8,left:0,right:0,[^}]*zIndex:1000/);
  assert.match(app, /cloudBanner:\{backgroundColor:'#1d6b45'[^}]*width:'92%'/);
});


test('schedule list view and text sharing are wired into the weekly schedule', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.ok(app.includes('const scheduleListView = ('));
  assert.ok(app.includes("viewMode==='list' ? scheduleListView"));
  assert.ok(app.includes("setViewMode('list')"));
  assert.ok(app.includes('const exportTextList = async () =>'));
  assert.ok(app.includes("Share.share({title:'Grafik pracy',message:lines.join('\\n')})"));
  assert.ok(app.includes('listExport(true,sharePerson)'));
  assert.ok(app.includes("personFilter==='all'||s.person===personFilter"));
});

test('each schedule shift supports independent warehouse and time overrides persisted in the cloud slot map', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const helpers = fs.readFileSync(new URL('../scheduleHelpers.js', import.meta.url), 'utf8');
  assert.ok(app.includes("import {emptyWeek, generateWeek, cloneWeek, shiftTime, hexToRgb, contrastText} from './scheduleHelpers';"));
  assert.ok(helpers.includes("export function shiftTime(times,slot,shift=null)"));
  assert.ok(helpers.includes("shift?.startTime"));
  assert.ok(helpers.includes("shift?.endTime"));
  assert.match(app, /const openShiftEditor = \(dayIndex,shiftIndex\) =>/);
  assert.match(app, /updateShift\(edit\.dayIndex,edit\.shiftIndex,\{startTime:start,endTime:end\}\)/);
  assert.match(app, /updateShift\(edit\.dayIndex,edit\.shiftIndex,\{warehouse:w\}\)/);
  assert.match(app, /map\[\x60shift_\$\{date\}_\$\{si \+ 1\}\x60\] = \{/);
  assert.match(app, /\.\.\.shift,[\s\S]*?warehouse: shift\.warehouse/);
  assert.match(app, /ZAPISZ GODZINY TEJ ZMIANY/);
  assert.match(app, /Przywróć godziny całego tygodnia/);
});


test('custom employees are included in weekly totals without assuming only P, M and L', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app, /Object\.keys\(PEOPLE\)\.forEach\(key => \{ result\[key\]=createTotals\(\); \}\)/);
  assert.match(app, /if \(!result\[shift\.person\]\) result\[shift\.person\]=createTotals\(\)/);
  assert.match(app, /\},\[currentWeek,currentWeekHours,PEOPLE\]\)/);
});

test('shared schedule export omits the warehouse label and uses clean weekday date text', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app, /\{!forExport && <Text style=\{S\.tableWarehouse\}>\{currentWeekWarehouse\}<\/Text>\}/);
  assert.match(app, /\{DAYS\[i\]\} \{shortDate\(date\)\}/);
  assert.doesNotMatch(app, /\{DAYS\[i\]\}\\n\{shortDate\(date\)\}/);
});

test('weekly summary sharing lists only employees with assigned shifts and the share button is full width', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app, /const shareWeeklySummary = async \(\) =>/);
  assert.match(app, /Object\.keys\(PEOPLE\)[\s\S]*?\.filter\(key => \(counts\[key\] \|\| 0\)>0\)/);
  assert.match(app, /Wybierz formę udostępnienia:/);
  assert.match(app, /TEKST DO SKOPIOWANIA/);
  assert.match(app, /OBRAZ JPG/);
  assert.match(app, /captureRef\(summaryExportRef, \{format:'jpg'/);
  assert.match(app, /title:'Podsumowanie tygodnia',message:summary\.map\(item=>item\.label\)\.join/);
  assert.match(app, /UDOSTĘPNIJ PODSUMOWANIE TYGODNIA/);
  assert.match(app, /style=\{\[S\.generateFull,\{marginTop:0,marginBottom:12,minHeight:52,justifyContent:'center'\}\]\}/);
});


test('GPS point assignment resolves the driver from the active day shift in Europe/Warsaw', async () => {
  const calls=[];
  const query=async(sql,params=[])=>{
    calls.push({sql,params});
    if(sql.includes("collection_name='schedules'"))return {rows:[{doc_id:'2026-12-07',payload:{config:{hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}},shifts:{'shift_2026-12-07_1':{person:'P'}}}}]};
    if(sql.includes("collection_name='settings'"))return {rows:[{payload:{personColors:{P:'#123456'},customPeople:{}}}]};
    return {rows:[]};
  };
  const result=await resolveGpsDriverAssignment(query,new Date('2026-12-07T08:00:00.000Z'));
  assert.equal(result.driverKey,'P');
  assert.equal(result.driverName,'Paweł Błoński');
  assert.equal(result.driverColor,'#123456');
  assert.equal(result.shiftDate,'2026-12-07');
  assert.equal(result.shiftNumber,1);
});

test('GPS point assignment attributes after-midnight samples to the previous overnight shift', async () => {
  const query=async(sql)=>{
    if(sql.includes("collection_name='schedules'"))return {rows:[{doc_id:'2026-12-07',payload:{config:{hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}},shifts:{'shift_2026-12-07_2':{person:'M'}}}}]};
    if(sql.includes("collection_name='settings'"))return {rows:[{payload:{personColors:{M:'#abcdef'}}}]};
    return {rows:[]};
  };
  const result=await resolveGpsDriverAssignment(query,new Date('2026-12-08T00:00:00.000Z'));
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftDate,'2026-12-07');
  assert.equal(result.shiftNumber,2);
  assert.equal(result.shiftStartedAt,'2026-12-07T15:00:00.000Z');
  assert.equal(result.shiftEndedAt,'2026-12-07T01:00:00.000Z'.replace('2026-12-07T01:00:00.000Z','2026-12-08T01:00:00.000Z'));
});

test('GPS trip builder never merges points from different scheduled drivers or shifts', () => {
  const base={latitude:51,longitude:16,accuracy:5,altitude:100,speed:10,heading:0,received_at:'2026-12-07T08:00:00.000Z'};
  const rows=[
    {...base,id:1,observed_at:'2026-12-07T08:00:00.000Z',driver_key:'P',driver_name:'Paweł',driver_color:'#123456',shift_date:'2026-12-07',shift_number:1},
    {...base,id:2,latitude:51.005,observed_at:'2026-12-07T08:01:00.000Z',driver_key:'P',driver_name:'Paweł',driver_color:'#123456',shift_date:'2026-12-07',shift_number:1},
    {...base,id:3,latitude:51.010,observed_at:'2026-12-07T08:02:00.000Z',driver_key:'M',driver_name:'Mateusz',driver_color:'#abcdef',shift_date:'2026-12-07',shift_number:1},
    {...base,id:4,latitude:51.015,observed_at:'2026-12-07T08:03:00.000Z',driver_key:'M',driver_name:'Mateusz',driver_color:'#abcdef',shift_date:'2026-12-07',shift_number:1}
  ];
  const trips=buildTrips(rows,{vehicleId:'vehicle',includePoints:true});
  assert.equal(trips.length,2);
  assert.deepEqual(new Set(trips.map(x=>x.driverKey)),new Set(['P','M']));
  assert.ok(trips.every(x=>x.points.every(point=>point.driverKey===x.driverKey)));
});

test('GPS trip builder keeps one route across long gaps and stops in the same assigned shift', () => {
  const base={latitude:51,longitude:16,accuracy:5,altitude:100,speed:10,heading:0,received_at:'2026-12-07T08:00:00.000Z',driver_key:'P',shift_date:'2026-12-07',shift_number:2};
  const rows=[
    {...base,id:21,latitude:51.000,observed_at:'2026-12-07T08:00:00.000Z'},
    {...base,id:22,latitude:51.005,observed_at:'2026-12-07T08:01:00.000Z'},
    {...base,id:23,latitude:51.005,observed_at:'2026-12-07T08:51:00.000Z',speed:0},
    {...base,id:24,latitude:51.005,observed_at:'2026-12-07T09:21:00.000Z',speed:0},
    {...base,id:25,latitude:51.010,observed_at:'2026-12-07T09:22:00.000Z'}
  ];
  const trips=buildTrips(rows,{vehicleId:'vehicle',includePoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].pointCount,5);
  assert.equal(trips[0].shiftNumber,2);
});

test('GPS trip builder keeps separate trips across scheduled shift boundaries', () => {
  const base={latitude:51,longitude:16,accuracy:5,altitude:100,speed:10,heading:0,received_at:'2026-12-07T08:00:00.000Z',driver_key:'P'};
  const rows=[
    {...base,id:11,latitude:51.000,observed_at:'2026-12-07T08:00:00.000Z',shift_date:'2026-12-07',shift_number:1},
    {...base,id:12,latitude:51.005,observed_at:'2026-12-07T08:01:00.000Z',shift_date:'2026-12-07',shift_number:1},
    {...base,id:13,latitude:51.010,observed_at:'2026-12-07T08:02:00.000Z',shift_date:'2026-12-07',shift_number:2},
    {...base,id:14,latitude:51.015,observed_at:'2026-12-07T08:03:00.000Z',shift_date:'2026-12-07',shift_number:2}
  ];
  const trips=buildTrips(rows,{vehicleId:'vehicle',includePoints:true});
  assert.equal(trips.length,2);
  assert.deepEqual(new Set(trips.map(x=>x.shiftNumber)),new Set([1,2]));
});

test('central GPS history schema persists immutable driver and shift attribution', async () => {
  const fs=await import('node:fs/promises');
  const schema=await fs.readFile(new URL('../../backend/schema.sql',import.meta.url),'utf8');
  const server=await fs.readFile(new URL('../../backend/server.js',import.meta.url),'utf8');
  assert.match(schema,/ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS driver_key TEXT/);
  assert.match(schema,/shift_started_at TIMESTAMPTZ/);
  assert.match(server,/resolveGpsDriverAssignment\(q,observed,/);
  assert.ok(server.includes("app.patch('/api/gps/:vehicleId/points/:pointId'"));
});


test('schedule export offers direct device saving and weekly notification opens configured WhatsApp group', async () => {
  const app = await fs.promises.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app, /import \* as FileSystem from 'expo-file-system\/legacy'/);
  assert.match(app, /StorageAccessFramework\.requestDirectoryPermissionsAsync/);
  assert.match(app, /ZAPISZ JPG NA URZĄDZENIU/);
  assert.match(app, /ZAPISZ PDF NA URZĄDZENIU/);
  assert.match(app, /saveFileToDevice\(uri,'image\/jpeg',summaryFileName/);
  assert.match(app, /Linking\.openURL\(reportGroupLink\.trim\(\)\)/);
});

test('warehouse map locations include configured coordinates and Google Maps links only', () => {
  const locations=getWarehouseLocations({
    'PNT A':{latitude:51,longitude:16,radius:220},
    'ECE':{latitude:51.01,longitude:16.01,radius:250},
    'UNKNOWN':{latitude:51.02,longitude:16.02}
  });
  assert.equal(locations.length,11);
  assert.equal(locations.find(x=>x.name==='PNT A').latitude,51);
  assert.equal(locations.find(x=>x.name==='PNT A').longitude,16);
  assert.equal(locations.find(x=>x.name==='PNT A').mapUrl,'https://maps.app.goo.gl/7AE6U1L3m8qJDAiWA');
  assert.equal(locations.find(x=>x.name==='ECE').radius,250);
  assert.equal(locations.some(x=>x.name==='UNKNOWN'),false);
});

const warehouseDistanceForTest=(a,b)=>{
  const rad=v=>v*Math.PI/180,R=6371000;
  const dLat=rad(b.latitude-a.latitude),dLon=rad(b.longitude-a.longitude);
  const lat1=rad(a.latitude),lat2=rad(b.latitude);
  const h=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLon/2)**2;
  return R*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));
};

test('warehouse detection zones are expanded where possible and never overlap', () => {
  const locations=getWarehouseLocations({});
  const circularZones=locations.filter(location=>!location.boundary);
  for (let i=0;i<circularZones.length;i++) {
    for (let j=i+1;j<circularZones.length;j++) {
      const a=circularZones[i],b=circularZones[j];
      const meters=warehouseDistanceForTest(a,b);
      assert.ok(a.radius+b.radius < meters, a.name+' and '+b.name+' zones must not overlap');
    }
  }
  assert.ok(locations.some(x=>x.name==='GLP B' && x.boundary?.length===5));
  assert.ok(locations.some(x=>x.name==='GLP C' && x.boundary?.length===5));
  assert.equal(locations.some(x=>x.name==='GLP'),false);
  assert.ok(locations.find(x=>x.name==='ECE').radius>=280);
});

test('warehouse detection uses the configured radius and nearest matching warehouse', () => {
  const geo={
    'PNT A':{latitude:51,longitude:16,radius:220},
    'ECE':{latitude:51.01,longitude:16.01,radius:220}
  };
  assert.equal(findNearestWarehouse({latitude:51.0003,longitude:16.0003},geo)?.name,'PNT A');
  assert.equal(findNearestWarehouse({latitude:51.05,longitude:16.05},geo),null);
});

test('GPS trip is labelled with its detected warehouse origin and destination', () => {
  const geo={
    'PNT A':{latitude:51,longitude:16,radius:220},
    'ECE':{latitude:51.01,longitude:16.01,radius:220}
  };
  const route=getTripWarehouseRoute({
    start:{latitude:51.0002,longitude:16.0002},
    end:{latitude:51.0102,longitude:16.0102}
  },geo);
  assert.equal(route.origin.name,'PNT A');
  assert.equal(route.destination.name,'ECE');
  assert.equal(route.label,'PNT A → ECE');
});

test('live and trip maps render configured warehouse pins and map links', () => {
  const live=fs.readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
  const trips=fs.readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
  assert.match(live,/getWarehouseLocations\(warehouseGeo\)/);
  assert.match(live,/bindTooltip\(w\.name/);
  assert.match(trips,/getWarehouseLocations\(warehouseGeo\)/);
  assert.match(trips,/data\.warehouses\.forEach/);
  assert.match(trips,/document\.createElementNS/);
  assert.match(trips,/getTripWarehouseRoute/);
});


test('all eleven warehouse locations and KML polygon boundaries are available by default', () => {
  const locations = getWarehouseLocations({});
  assert.equal(locations.length, 11);
  const expectedPolygonWarehouses = ['PNT A','PNT B','PNT C','GLP B','GLP C','SP3','UNICO','ECE','DC1','DC2','DC3'];
  assert.deepEqual(Object.keys(DEFAULT_WAREHOUSE_GEO).sort(), expectedPolygonWarehouses.slice().sort());
  for (const name of expectedPolygonWarehouses) {
    const actual = locations.find(location => location.name === name);
    assert.ok(Array.isArray(actual?.boundary) && actual.boundary.length >= 3, name + ' should use its KML polygon');
  }
  for (const name of ['DC1','DC2','DC3']) {
    const point = DEFAULT_WAREHOUSE_GEO[name];
    assert.equal(findNearestWarehouse(point)?.name, name);
  }
  for (const [name, point] of Object.entries(DEFAULT_WAREHOUSE_GEO)) {
    const actual = locations.find(location => location.name === name);
    assert.ok(actual, name + ' should be rendered on maps');
    assert.equal(actual.latitude, point.latitude);
    assert.equal(actual.longitude, point.longitude);
    assert.equal(actual.mapUrl, WAREHOUSE_MAP_LINKS[name]);
  }
});

test('manual warehouse calibration overrides defaults without removing other warehouses', () => {
  const locations = getWarehouseLocations({
    'PNT A': {latitude:51.1, longitude:16.1, radius:90}
  });
  assert.equal(locations.length, 11);
  const pntA = locations.find(location => location.name === 'PNT A');
  assert.equal(pntA.latitude, 51.1);
  assert.equal(pntA.longitude, 16.1);
  assert.equal(pntA.radius, 90);
  assert.equal(locations.find(location => location.name === 'ECE').latitude, DEFAULT_WAREHOUSE_GEO.ECE.latitude);
});

test('schedule template pack contains six distinct visual themes and a separate weekly summary theme', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  for (const theme of ['neon','pastel','outline','industrial','pop','mint']) assert.match(app, new RegExp("id:'" + theme + "'"));
  assert.match(app, /summaryTemplate/);
  assert.match(app, /setSummaryTemplate/);
  assert.match(app, /templates:viewTemplates,summaryTemplate/);
});
test('app release version and Android versionCode are valid', () => {
  const appConfig = JSON.parse(fs.readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.match(appConfig.expo.version, /^\d+\.\d+$/);
  assert.ok(Number.isInteger(appConfig.expo.android.versionCode));
  assert.ok(appConfig.expo.android.versionCode > 0);
});


test('public employee schedule links use a read-only unauthenticated API and standalone web view', () => {
  const backend = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../App.js', import.meta.url), 'utf8');
  const view = fs.readFileSync(new URL('../PublicScheduleView.js', import.meta.url), 'utf8');
  const start = backend.indexOf("app.get('/api/public/schedule'");
  const end = backend.indexOf('async function lockDocument', start);
  assert.ok(start >= 0 && end > start);
  const route = backend.slice(start, end);
  assert.match(route, /publicScheduleReadLimit/);
  assert.doesNotMatch(route.slice(0, route.indexOf('async\(req,res\)')), /auth/);
  assert.match(route, /collection_name=\$1 AND doc_id=\$2/);
  assert.ok(route.includes(String.raw`if(!/^\d{4}-\d{2}-\d{2}$/.test(weekId))`));
  assert.ok(route.includes(String.raw`!/^shift_\d{4}-\d{2}-\d{2}_[12]$/.test(key)`));
  assert.match(app, /get\('pracownik'\)/);
  assert.match(app, /<PublicScheduleView personKey=\{publicPerson\}/);
  assert.match(view, /Pokaż grafik wszystkich pracowników/);
  assert.match(view, /setInterval\(load,15000\)/);
  assert.doesNotMatch(view, /Auto \/ GPS|Podsumowanie|Ustawienia|Czat/);
});

test('admin can copy three stable public employee schedule links', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app, /Publiczne linki do grafików/);
  for (const key of ['P','M','L']) assert.ok(app.includes("key:'" + key + "'"));
  assert.match(app, /\?pracownik=/);
  assert.match(app, /Clipboard\.setStringAsync\(url\)/);
});


test('trip detail route line is thin and uses a subtle casing on both platforms', async () => {
  const panel=await fs.promises.readFile(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
  assert.match(panel,/stroke-width","2\.4"/);
  assert.match(panel,/stroke-width","4\.2"/);
  assert.match(panel,/stroke-opacity","0\.72"/);
  assert.doesNotMatch(panel,/stroke-width","6"/);
});

test('Android trip detail map uses hardware WebView, resizes after load and has an OpenStreetMap tile fallback', async () => {
  const panel = await fs.promises.readFile(new URL('../TripHistoryPanel.js', import.meta.url), 'utf8');
  const mapStart = panel.indexOf('<WebView ref={detailMapRef}');
  const mapEnd = panel.indexOf('/>', mapStart);
  const mapWebView = panel.slice(mapStart, mapEnd);
  assert.ok(mapStart >= 0 && mapEnd > mapStart);
  assert.match(mapWebView, /androidLayerType="hardware"/);
  assert.doesNotMatch(mapWebView, /androidLayerType="software"/);
  assert.match(mapWebView, /mixedContentMode="compatibility"/);
  assert.match(mapWebView, /setTimeout\(\(\)=>window\.setTripMapSize/);
  assert.match(panel, /tile\.openstreetmap\.org/);
  assert.match(panel, /tile\.openstreetmap\.fr\/osmfr/);
  assert.match(panel, /observed_at/);
  assert.match(panel, /document\.createElementNS/);
  assert.match(panel, /<iframe title="Mapa wybranego przejazdu" srcDoc=/);
  assert.doesNotMatch(panel, /leafletScript|cdn\.jsdelivr\.net\/npm\/leaflet|unpkg\.com\/leaflet/);
});

test('GLP B and GLP C use separate exact KML polygon boundaries and generic GLP is removed', () => {
  const locations=getWarehouseLocations({});
  const glpB=locations.find(location=>location.name==='GLP B');
  const glpC=locations.find(location=>location.name==='GLP C');
  assert.ok(glpB?.boundary?.length===5);
  assert.ok(glpC?.boundary?.length===5);
  assert.equal(locations.some(location=>location.name==='GLP'),false);
  assert.equal(findNearestWarehouse({latitude:50.994642057813245,longitude:16.94825338255272})?.name,'GLP B');
  assert.equal(findNearestWarehouse({latitude:50.995952345633995,longitude:16.94560910214745})?.name,'GLP C');
});


test('live GPS map displays every active vehicle together, not only the assigned vehicle', async () => {
  const fs = await import('node:fs/promises');
  const dashboard = await fs.readFile(new URL('../LiveLocationDashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard, /const \[location,setLocation\]=useState\(null\),\[fleet,setFleet\]=useState\(\[\]\)/);
  assert.match(dashboard, /setFleet\(ordered\)/);
  assert.match(dashboard, /buildLiveMapData\(fleet,currentShiftHistory/);
  assert.match(dashboard, /d\.vehicles\|\|\(d\.current\?\[d\.current\]:\[\]\)/);
  assert.match(dashboard, /vehicle\.registration\|\|\("Pojazd "/);
  assert.doesNotMatch(dashboard, /rows\.filter\(x=>requested\?/);
});

test('employee chat is completely removed from app navigation and screen rendering', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /\['chat','💬','Czat'\]/);
  assert.doesNotMatch(app, /tab==='chat'/);
  assert.doesNotMatch(app, /Czat pracowników|ChatComposer|chatMessages|chatMessages/);
});


test('weekly summary tab renders inline without a missing summary variable', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app, /tab==='summary' \? \(\s*<ScrollView/);
  assert.doesNotMatch(app, /tab==='summary' \? summary/);
  assert.match(app, /selectedSummaryKeys\.map\(key=>/);
  assert.match(app, /item\.money/);
  assert.match(app, /Kalendarz przepracowanych dni/);
});
 
test('weekly setup modal is declared and wired to its existing create and dismiss handlers', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app, /const weekSetupDialog = \(/);
  assert.match(app, /\{weekSetupDialog\}/);
  assert.match(app, /visible=\{!!weekSetup\}/);
  assert.match(app, /onPress=\{confirmWeekSetup\}/);
  assert.match(app, /setWeekSetupHours\(value\)/);
  assert.match(app, /setWeekSetupRotation\(value\)/);
  assert.match(app, /setWeekSetupWarehouse\(value\)/);
  assert.match(app, /setDismissedWeekSetupKey\(iso\(date\)\)/);
});

test('all AppRuntime style references have matching StyleSheet definitions', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const styleBlock = app.slice(app.indexOf('const S = StyleSheet.create'));
  const used = [...new Set([...app.matchAll(/\\bS\\.([A-Za-z_$][\\w$]*)/g)].map(match => match[1]))];
  const declared = [...styleBlock.matchAll(/^\\s*([A-Za-z_$][\\w$]*)\\s*:/gm)].map(match => match[1]);
  assert.deepEqual(used.filter(name => !declared.includes(name)), []);
});


test('Grafik Pracy Firebase Hosting deployment requires a distinct dedicated site target', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/web.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('GRAFIK_PRACY_FIREBASE_HOSTING_SITE_ID'));
  assert.ok(workflow.includes('FIREBASE_HOSTING_SITE_ID'));
  assert.ok(workflow.includes('firebase hosting:sites:list'));
  assert.ok(workflow.includes("c.hosting.target='grafik-pracy'"));
  assert.ok(workflow.includes("hosting:{'grafik-pracy':[site]}"));
  assert.ok(workflow.includes('firebase deploy --only hosting:grafik-pracy'));
  assert.ok(workflow.includes('Upload web artifact'));
  assert.ok(workflow.indexOf('Upload web artifact') < workflow.indexOf('Prepare isolated Firebase service account'));
  assert.ok(!workflow.includes('firebase deploy --only hosting --project'));
});

test('Grafik Pracy APK is automatically released after product code changes but not test-only changes', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  const pushBlock = workflow.slice(workflow.indexOf('  push:'), workflow.indexOf('permissions:'));
  assert.ok(workflow.includes('workflow_dispatch:'));
  assert.ok(pushBlock.includes('"GrafikPracy_Final/**"'));
  assert.ok(pushBlock.includes('"!GrafikPracy_Final/tests/**"'));
  assert.ok(pushBlock.includes('"!GrafikPracy_Final/**/*.test.js"'));
  assert.ok(pushBlock.includes('"!GrafikPracy_Final/**/__tests__/**"'));
  assert.ok(pushBlock.includes('".github/workflows/build-apk.yml"'));
});

test('Grafik Pracy APK release gate requires a version newer than latest release and higher Android versionCode', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('Verify release version is newer than latest official release'));
  assert.ok(workflow.includes('LATEST_TAG='));
  assert.ok(workflow.includes('LATEST_VERSION='));
  assert.ok(workflow.includes('CURRENT_VERSION='));
  assert.ok(workflow.includes('sort -V'));
  assert.ok(workflow.includes('CURRENT_CODE='));
  assert.ok(workflow.includes('OLD_CODE='));
  assert.ok(workflow.includes('[ "$CURRENT_CODE" -le "$OLD_CODE" ]'));
  assert.ok(workflow.includes('New APK must increase versionName and versionCode over the latest release'));
});

test('Grafik Pracy Hosting deploy requires explicit site approval', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/web.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('GRAFIK_PRACY_HOSTING_DEPLOY_APPROVED'));
  assert.ok(workflow.includes('[ "$GRAFIK_PRACY_HOSTING_DEPLOY_APPROVED" != "grafik-pracy" ]'));
  assert.ok(workflow.includes('GRAFIK_PRACY_HOSTING_DEPLOY_APPROVED=grafik-pracy'));
});


test('Grafik Pracy APK release gate supports manual retries and refuses an existing release tag', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('workflow_dispatch:'));
  assert.ok(workflow.includes('gh api "repos/$GITHUB_REPOSITORY/releases/latest"'));
  assert.ok(workflow.includes('gh release view "$RELEASE_TAG"'));
  assert.ok(workflow.includes('Refusing to overwrite a published APK'));
});

test('APK release workflow is restricted to main', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes("if: github.ref == 'refs/heads/main'"));
});


test('APK release gate requires versionName to increase semantically', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('sort -V'));
  assert.ok(workflow.includes('CURRENT_VERSION" != "$HIGHEST_VERSION"'));
});


test('APK release verifies an in-place upgrade from the latest published release before publishing', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('gh api "repos/$GITHUB_REPOSITORY/releases/latest"'));
  assert.ok(workflow.includes('gh release download "$LATEST_TAG" --pattern app-release.apk'));
  assert.ok(workflow.includes('Install latest release and upgrade to current version on Android emulator'));
  assert.ok(workflow.includes('Latest-release upgrade verified'));
  assert.ok(workflow.indexOf('Install latest release and upgrade to current version on Android emulator') < workflow.indexOf('Publish APK as latest GitHub Release'));
  assert.ok(workflow.indexOf('Upload APK artifact') < workflow.indexOf('Publish APK as latest GitHub Release'));
  assert.ok(!workflow.includes('releases/download/v1.4.0'));
});


test('workflow-only and test-only changes have a lightweight regression-validation path', async () => {
  const fs = await import('node:fs/promises');
  const full = await fs.readFile(new URL('../../.github/workflows/pr-validation.yml', import.meta.url), 'utf8');
  const light = await fs.readFile(new URL('../../.github/workflows/workflow-validation.yml', import.meta.url), 'utf8');
  const paths = full.slice(full.indexOf('    paths:'), full.indexOf('permissions:'));
  assert.ok(paths.includes('!GrafikPracy_Final/tests/**'));
  assert.ok(paths.includes('!GrafikPracy_Final/**/*.test.js'));
  assert.ok(paths.includes('.github/workflows/**'));
  assert.ok(light.includes('.github/workflows/**'));
  assert.ok(light.includes('GrafikPracy_Final/tests/**'));
  assert.ok(light.includes('backend/**/*.test.js'));
  assert.ok(light.includes('npm test'));
  assert.ok(light.includes('node --test backend/*.test.js'));
  assert.ok(!light.includes('Build release APK'));
});


test('lightweight workflow validation parses every GitHub Actions YAML file', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/workflow-validation.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('YAML.load_file(file, aliases: true)'));
});


test('APK release workflow runs regression suites before building or publishing', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('name: Run production regression tests'));
  assert.ok(workflow.includes('run: npm test'));
  assert.ok(workflow.includes('node --test backend/*.test.js'));
});


test('APK release verifies central API health before building the release candidate', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('name: Verify central API health'));
  assert.ok(workflow.includes('$EXPO_PUBLIC_API_URL/api/health'));
});


test('fleet GPS endpoint allows only known roles and scopes locator vehicles to active assignments', async () => {
  const fs = await import('node:fs/promises');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.get('/api/gps/vehicles'");
  const end = server.indexOf("\n});", start) + 4;
  const route = server.slice(start, end);
  assert.ok(route.includes("'/api/gps/vehicles',auth,gpsReadLimit,gpsReader,"));
  assert.ok(server.includes("role==='locator'||canReadVehicleTelemetry({role,userId:id,personKey:person_key,unlinkedApproved:req.user.unlinked_access_approved})"));
  assert.match(route, /req\.user\.role==='locator'/);
  assert.match(route, /EXISTS \(SELECT 1 FROM assignments a WHERE a\.vehicle_id=v\.id AND a\.user_id=\$1 AND a\.active=true\)/);
  assert.match(route, /WHERE v\.active=true ORDER BY v\.registration/);
  assert.doesNotMatch(route, /req\.user\.role==='guest'/);
});

test('central GPS history contract exposes warehouse events and idempotent point ingestion', async () => {
  const fs = await import('node:fs/promises');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const insert = await fs.readFile(new URL('../../backend/gpsHistoryInsert.js', import.meta.url), 'utf8');
  const schema = await fs.readFile(new URL('../../backend/schema.sql', import.meta.url), 'utf8');
  assert.match(server, /buildWarehouseStops\(r\.rows,\{warehouseGeo\}\)/);
  assert.match(server, /warehouseStops\}\)/);
  assert.match(server, /historyInsert=await insertGpsHistoryPoint\(q,/);
  assert.match(server, /pointId,inserted:historyInsert\.inserted,duplicate:historyInsert\.duplicate/);
  assert.match(insert, /ON CONFLICT \(vehicle_id,point_id\) WHERE point_id IS NOT NULL DO NOTHING RETURNING id/);
  assert.match(schema, /gps_history_vehicle_point_idx/);
});

test('central API atomically bootstraps the first administrator and enforces a single active admin', async () => {
  const fs = await import('node:fs/promises');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const panel = await fs.readFile(new URL('../AdminUsersPanel.js', import.meta.url), 'utf8');
  assert.match(server, /registerUserTransaction\(/);
  assert.match(server, /canCreateUserWithRole\(role\)/);
  assert.match(server, /canChangeUserRole\(u\.role,nextRole\)/);
  assert.match(server, /LAST_ADMIN_REQUIRED/);
  assert.match(server, /ADMIN_ALREADY_EXISTS/);
  assert.match(server, /app\.get\('\/api\/assignments',auth,admin/);
  assert.match(panel, /roleOptions=modal\?\.mode==='create'/);
  assert.match(panel, /activeAdminCount=users\.filter\(u=>u\.role==='admin'&&!u\.disabled\)\.length/);
  assert.match(panel, /Wykryto \{activeAdminCount\} aktywnych administratorów/);
  assert.doesNotMatch(panel, /\{ROLES\.map\(role=>/);
});

test('central API validates the document collection allowlist on deletion', async () => {
  const fs = await import('node:fs/promises');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.delete('/api/store/:collection/:id'");
  const end = server.indexOf('\n});', start) + 4;
  assert.ok(start >= 0 && end > start);
  assert.match(server.slice(start,end), /assertCollectionName\(req\.params\.collection\)/);
});

test('GPS trip detail uses bounded shared history and a capped single route response', async () => {
  const fs = await import('node:fs/promises');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.get('/api/gps/:vehicleId/trips/:tripId'");
  const end = server.indexOf("app.get('/api/gps/:vehicleId/history'", start);
  const route = server.slice(start,end);
  assert.ok(route.includes('tripId.match'));
  assert.ok(route.includes('readTripHistoryRows(vehicle.id,{tripAnchorId:match[1]},query)'));
  assert.ok(route.includes('detailTripId:tripId,maxDetailPoints:MAX_TRIP_DETAIL_POINTS'));
  assert.ok(route.includes("error:'GPS_TRIP_DETAIL_TOO_LARGE'"));
  assert.ok(server.includes('const MAX_TRIP_DETAIL_POINTS=40000'));
  assert.ok(route.includes('auth,gpsReadLimit,withTripHistorySlot'));
  assert.ok(!route.includes('LIMIT 300000'));
});

test('GPS trip history and archive queries use bounded retention windows and practical point limits', async () => {
  const fs = await import('node:fs/promises');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.ok(server.includes("FROM gps_history WHERE vehicle_id=$1 AND id=$2 AND observed_at>=NOW()-INTERVAL '400 days'"));
  assert.ok(server.includes("observed_at >= CASE WHEN w.older THEN NOW()-INTERVAL '400 days' ELSE NOW()-INTERVAL '30 days' END"));
  assert.ok(server.includes("observed_at < CASE WHEN w.older THEN NOW()-INTERVAL '30 days'"));
  assert.ok(server.includes('ORDER BY observed_at DESC,id DESC LIMIT 120000'));
  assert.ok(server.includes('const MAX_ACTIVE_TRIP_READS=2'));
  assert.ok(server.includes("observed_at>=NOW()-INTERVAL '7 days' ORDER BY observed_at DESC LIMIT 5000"));
});


test('recovery balance normalization supports dynamic employees and rejects invalid or negative values', () => {
  const normalized = normalizeRecoveryBalances({P:'2.5',M:-4,L:'bad',X:7}, ['P','M','L','X']);
  assert.deepEqual(normalized, {P:2.5,M:0,L:0,X:7});
  assert.deepEqual(normalizeRecoveryBalances(null, ['P','M']), {P:0,M:0});
});

test('recovery ledger normalization preserves valid entries, filters malformed entries and caps history at 500', () => {
  const valid = {id:'entry-1',person:'X',delta:'2',reason:'korekta'};
  const invalid = [
    null,
    {id:'no-person',delta:1,reason:'x'},
    {id:'no-reason',person:'P',delta:1},
    {id:'zero',person:'P',delta:0,reason:'x'},
    {id:'bad-delta',person:'P',delta:'bad',reason:'x'},
    {id:'',person:'P',delta:1,reason:'x'}
  ];
  const normalized = normalizeRecoveryLedger([valid,...invalid], ['P','M','L','X']);
  assert.deepEqual(normalized, [valid]);
  const many = Array.from({length:520}, (_,i)=>({id:'e'+i,person:'P',delta:1,reason:'test'}));
  assert.equal(normalizeRecoveryLedger(many).length, 500);
  assert.deepEqual(normalizeRecoveryLedger({not:'an array'}), []);
});

test('AppRuntime delegates recovery normalization to the pure recovery ledger module', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app, /import \{normalizeRecoveryBalances, normalizeRecoveryLedger\} from '\.\/recoveryLedger'/);
  assert.doesNotMatch(app, /const normalizeRecoveryBalances\s*=/);
  assert.doesNotMatch(app, /const normalizeRecoveryLedger\s*=/);
});


test('GPS queue flush is bounded to 20 acknowledged points per background pass', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(service, /const LOCATION_QUEUE_MAX_UPLOADS_PER_PASS=20;/);
  const start = service.indexOf('async function flushLocationQueueInternal');
  const end = service.indexOf('\nlet saveQueue', start);
  assert.ok(start >= 0 && end > start);
  const flush = service.slice(start, end);
  assert.match(flush, /let sent=0;/);
  assert.match(flush, /while\(state\.total&&sent<LOCATION_QUEUE_MAX_UPLOADS_PER_PASS\)/);
  const ack = flush.indexOf('await persistLocationQueueSegments(removed.segments,state.segments)');
  const count = flush.indexOf('sent+=1;', ack);
  assert.ok(ack >= 0 && count > ack);
  assert.match(flush, /return state\.total===0;/);
});


test('Android bottom navigation uses measured safe-area insets instead of a fixed spacer', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const packageJson = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(packageJson.dependencies['react-native-safe-area-context'], '~5.6.0');
  assert.match(app, /SafeAreaProvider/);
  assert.match(app, /useSafeAreaInsets/);
  assert.match(app, /<SafeAreaView edges=\{\['top','left','right'\]\} style=\{S\.container\}>/);
  assert.match(app, /<View style=\{\[S\.nav,\{paddingBottom:Math\.max\(insets\.bottom,4\)\}\]\}>/);
  assert.match(app, /return <SafeAreaProvider><AppContent \/><\/SafeAreaProvider>/);
});

test('trip history clears previous vehicle data and selected details before loading a new context', async () => {
  const fs = await import('node:fs/promises');
  const panel = await fs.readFile(new URL('../TripHistoryPanel.js', import.meta.url), 'utf8');
  const start = panel.indexOf('useEffect(() => {');
  const end = panel.indexOf('  },[vehicleId,historyRange]);', start);
  assert.ok(start >= 0 && end > start);
  const effect = panel.slice(start, end);
  const reset = effect.indexOf('setTrips([])');
  const firstLoad = effect.indexOf('loadTrips();');
  assert.ok(reset >= 0 && firstLoad > reset);
  assert.ok(effect.indexOf('closeDetail()') >= 0 && effect.indexOf('closeDetail()') < firstLoad);
  assert.ok(effect.includes("setError('')"));
  const close = panel.slice(panel.indexOf('  const closeDetail='),panel.indexOf('  const deniedOrInvalid='));
  for (const resetCall of ["setSelected(null)","setSelectedPoint(null)","setEditPoint(null)","setMatchedSegments([])","setMatchingStatus('')"]) {
    assert.ok(close.includes(resetCall), 'missing context reset: ' + resetCall);
  }
  assert.match(effect,/return \(\)=>\{active=false;tripContextRef\.current\+\+;detailSequenceRef\.current\+\+;.*clearInterval\(timer\);\}/);
  assert.match(panel, /const tripContextRef = useRef\(0\);/);
  assert.match(effect, /const contextId=\+\+tripContextRef\.current;/);
  const openTripStart=panel.indexOf('  const openTrip=async trip=>{');
  const openTripEnd=panel.indexOf('  const openedInitialTrip',openTripStart);
  const openTripSource=panel.slice(openTripStart,openTripEnd);
  assert.match(openTripSource,/contextId===tripContextRef\.current&&requestId===detailSequenceRef\.current&&contextKey===currentKeyRef\.current/);
  assert.match(openTripSource,/if\(!isCurrent\(\)\)return;/);
  assert.match(openTripSource,/if\(isCurrent\(\)\)\{[\s\S]*setError/);
  assert.match(openTripSource,/if\(isCurrent\(\)\)setLoading\(false\)/);
});


test('warehouse geofence validation rejects malformed and self-intersecting polygons',()=>{
  assert.deepEqual(validateWarehouseBoundary([]),{valid:false,reason:'BOUNDARY_REQUIRES_THREE_POINTS'});
  assert.equal(validateWarehouseBoundary([
    {latitude:51,longitude:17},{latitude:51,longitude:17},{latitude:51.1,longitude:17.1}
  ]).reason,'BOUNDARY_REQUIRES_THREE_UNIQUE_POINTS');
  assert.equal(validateWarehouseBoundary([
    {latitude:0,longitude:0},{latitude:1,longitude:1},{latitude:0,longitude:1},{latitude:1,longitude:0}
  ]).reason,'BOUNDARY_SELF_INTERSECTS');
  assert.equal(validateWarehouseBoundary([
    {latitude:0,longitude:0},{latitude:0,longitude:1},{latitude:1,longitude:1},{latitude:1,longitude:0}
  ]).valid,true);
});

test('warehouse geofence conflict detection catches intersecting and contained polygons but ignores separated sites',()=>{
  const square=(west,south,east,north)=>[
    {latitude:south,longitude:west},{latitude:south,longitude:east},
    {latitude:north,longitude:east},{latitude:north,longitude:west}
  ];
  assert.equal(warehouseBoundariesOverlap(square(0,0,2,2),square(1,1,3,3)),true);
  assert.equal(warehouseBoundariesOverlap(square(0,0,4,4),square(1,1,2,2)),true);
  assert.equal(warehouseBoundariesOverlap(square(0,0,1,1),square(2,2,3,3)),false);
  // Collinear supporting lines must not create a conflict when the segments
  // are separated; a shared endpoint or edge is still treated as a conflict.
  assert.equal(warehouseBoundariesOverlap(square(0,0,1,1),square(2,0,3,1)),false);
  assert.equal(warehouseBoundariesOverlap(square(0,0,1,1),square(1,0,2,1)),true);
});


test('central API rejects malformed warehouse geofence payloads before persistence',()=>{
  assert.deepEqual(validateWarehouseGeoPayload({}),{valid:true,reason:null});
  assert.deepEqual(validateWarehouseGeoPayload({warehouseGeo:{'PNT A':{latitude:51,longitude:17,radius:100}}}),{valid:true,reason:null});
  assert.equal(validateWarehouseGeoPayload({warehouseGeo:[]}).reason,'INVALID_WAREHOUSE_GEO');
  assert.equal(validateWarehouseGeoPayload({warehouseGeo:{'PNT A':{boundary:[{latitude:0,longitude:0},{latitude:1,longitude:1}]}}}).reason,'BOUNDARY_REQUIRES_THREE_POINTS');
  assert.deepEqual(validateWarehouseGeoPayload({warehouseGeo:{'PNT A':{boundary:[
    {latitude:0,longitude:0},{latitude:0,longitude:1},{latitude:1,longitude:1},{latitude:1,longitude:0}
  ]}}}),{valid:true,reason:null});
});


test('central API rejects overlapping warehouse geofences and reports the conflicting pair',()=>{
  const square=(west,south,east,north)=>[
    {latitude:south,longitude:west},{latitude:south,longitude:east},
    {latitude:north,longitude:east},{latitude:north,longitude:west}
  ];
  const overlapping={
    warehouseGeo:{
      'PNT A':{latitude:0.5,longitude:0.5,boundary:square(0,0,2,2)},
      'PNT B':{latitude:1.5,longitude:1.5,boundary:square(1,1,3,3)}
    }
  };
  const result=validateWarehouseGeoPayload(overlapping);
  assert.deepEqual(result,{valid:false,reason:'WAREHOUSE_GEOFENCE_OVERLAP',warehouses:['PNT A','PNT B']});
});

test('central API accepts separate warehouse geofences',()=>{
  const square=(west,south,east,north)=>[
    {latitude:south,longitude:west},{latitude:south,longitude:east},
    {latitude:north,longitude:east},{latitude:north,longitude:west}
  ];
  const result=validateWarehouseGeoPayload({
    warehouseGeo:{
      'PNT A':{latitude:0.5,longitude:0.5,boundary:square(0,0,1,1)},
      'PNT B':{latitude:2.5,longitude:2.5,boundary:square(2,2,3,3)}
    }
  });
  assert.deepEqual(result,{valid:true,reason:null});
});

test('intermediate stops appear on both maps and address lookup requires user interaction',()=>{
  const panel=fs.readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
  const stops=fs.readFileSync(new URL('../TripStops.js',import.meta.url),'utf8');
  assert.equal(panel.split('warehouseGeo, selected.stops)').length-1,2);
  assert.ok(panel.includes('<TripStops stops={selected.stops}/>'));
  assert.ok(panel.includes('data.markers.forEach'));
  assert.ok(stops.includes('onPress={lookup}'));
  assert.ok(stops.includes('reverseGeocodeAsync({latitude,longitude})'));
  assert.ok(stops.includes('accuracy<=20&&place?.streetNumber'));
  assert.ok(stops.includes('if(!Array.isArray(stops))return null'));
});

test('Now dashboard WWW preview loads raster tiles directly without a remote script or iframe', () => {
  const source = fs.readFileSync(new URL('../NowDashboard.js', import.meta.url), 'utf8');
  const web=source.slice(source.indexOf('function WebMiniMap('),source.indexOf('function FleetVehicleCard('));
  assert.doesNotMatch(source, /www\.maptiler\.com\/maps/);
  assert.match(source, /<WebMiniMap/);
  assert.doesNotMatch(web, /iframe|postMessage|<script|dangerouslySetInnerHTML/);
  assert.match(web, /<img/);
  assert.match(web, /referrerPolicy="strict-origin-when-cross-origin"/);
  assert.match(web, /https:\/\/www\.openstreetmap\.org\/copyright/);
  assert.match(web, /role="status"/);
  assert.match(web, /onError=/);
});

test('web mini map offers manual retry for failed tiles without changing their URL', () => {
  const source=fs.readFileSync(new URL('../NowDashboard.js', import.meta.url), 'utf8');
  const web=source.slice(source.indexOf('function WebMiniMap('),source.indexOf('function FleetVehicleCard('));
  assert.match(web, /Ponów mapę/);
  assert.match(web, /retryFailedTiles/);
  assert.match(web, /outcome!=='error'/);
  assert.match(web, /const canRetry=failed>0/);
  assert.match(web, /nadal oczekują na odpowiedź/);
  assert.match(web, /src=\{tile\.url\}/);
  assert.doesNotMatch(web, /setInterval\(|[?&](cache|retry|timestamp)=/);
});

test('web mini map accepts real zero coordinates and safe decimal strings only', async () => {
  const {webMapPosition} = await import('../webMiniMap.js');
  assert.deepEqual(webMapPosition({latitude:0,longitude:0}), {lat:0,lon:0});
  assert.deepEqual(webMapPosition({latitude:'12.3456',longitude:'-45.6789'}), {lat:12.3456,lon:-45.6789});
  for (const [latitude,longitude] of [[null,1],[' ',1],['',1],[false,1],[[],1],['0x20',1],['Infinity',1],[Infinity,0],[90,0],[-86,0],[0,181],[0,-181],[0,NaN]]) {
    assert.equal(webMapPosition({latitude,longitude}), null);
  }
  assert.deepEqual(webMapPosition({latitude:85.05112878,longitude:180}),{lat:85.05112878,lon:180});
});

test('local mini map tile calculation renders only viewport coverage at fixed zoom and wraps the antimeridian', async () => {
  const {visibleWebMapTiles}=await import('../webMiniMap.js');
  const center=visibleWebMapTiles(0,0,320,150);
  assert.deepEqual(visibleWebMapTiles('0','0',320,150),center);
  assert.ok(center.length>=2&&center.length<=6);
  assert.ok(center.every(t=>/^https:\/\/tile\.openstreetmap\.org\/15\/\d+\/\d+\.png$/.test(t.url)));
  assert.ok(center.every(t=>t.left<320&&t.left+256>0&&t.top<150&&t.top+256>0));
  const dateline=visibleWebMapTiles(0,180,320,150);
  assert.ok(dateline.some(t=>t.x===0));assert.ok(dateline.some(t=>t.x===32767));
  for(const latitude of [85.05112878,-85.05112878])assert.ok(visibleWebMapTiles(latitude,0,320,150).every(t=>t.y>=0&&t.y<32768));
  assert.deepEqual(visibleWebMapTiles(0,0,0,150),[]);assert.deepEqual(visibleWebMapTiles(90,0,320,150),[]);
  assert.deepEqual(visibleWebMapTiles(0,0,1e9,1e9),[]);
  const changed=visibleWebMapTiles(0.1,0,320,150);
  assert.notDeepEqual(center.map(t=>t.url),changed.map(t=>t.url));
});

test('GP 1.59 PR202 runs every E3 gate against the pinned official 1.58/61 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Prior release mapping remains required; current metadata is checked by PR203 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(await read('../RELEASE_NOTES_v1.59.md'),/1\.58\/61/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 201/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 202/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  assert.match(pr,/202\) tag=v1\.58; checksum=12ac36ab270ec76e20aee06f801ddb3ef5d7f350d3054836b0ddbcbdf1af7ea0 ;;/);
  assert.match(pr,/202\) OLD_VERSION=1\.58; OLD_CODE=61; NEW_VERSION=1\.59; NEW_CODE=62 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.59\) RELEASE_PR=202 ;;/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.60 PR203 runs every E3 gate against the pinned official 1.59/62 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Prior release mapping remains required; current metadata is checked by PR208 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(await read('../RELEASE_NOTES_v1.60.md'),/1\.59\/62/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 202/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 203/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  assert.match(pr,/203\) tag=v1\.59; checksum=8fa60ad48dc01b4c0ab74e3dd5a5e6dc352397c8fb193f3c90a95ba9d5c1f4f5 ;;/);
  assert.match(pr,/203\) OLD_VERSION=1\.59; OLD_CODE=62; NEW_VERSION=1\.60; NEW_CODE=63 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.60\) RELEASE_PR=203 ;;/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.61 PR208 runs every E3 gate against the pinned official 1.60/63 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current metadata checked by PR209 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(await read('../RELEASE_NOTES_v1.61.md'),/1\.60\/63/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 203/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 208/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  assert.match(pr,/208\) tag=v1\.60; checksum=e69a554f7641bd4686148ebd02278b0d1d8074a86c5fa60eb8ecc9c433f2d5b8 ;;/);
  assert.match(pr,/208\) OLD_VERSION=1\.60; OLD_CODE=63; NEW_VERSION=1\.61; NEW_CODE=64 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.61\) RELEASE_PR=208 ;;/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.62 PR209 runs every E3 gate against the pinned official 1.61/64 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current metadata checked by PR212 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(await read('../RELEASE_NOTES_v1.62.md'),/1\.61\/64/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 209/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  assert.match(pr,/209\) tag=v1\.61; checksum=8281e445ef8966dba1517b7d7714b6ef857ed4f99c84a2e89989f1be6bad077d ;;/);
  assert.match(pr,/209\) OLD_VERSION=1\.61; OLD_CODE=64; NEW_VERSION=1\.62; NEW_CODE=65 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.62\) RELEASE_PR=209 ;;/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.63 PR212 runs every E3 gate against the pinned official 1.62/65 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current metadata checked by PR217 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(await read('../RELEASE_NOTES_v1.63.md'),/1\.62\/65/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 212/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  assert.match(pr,/212\) tag=v1\.62; checksum=48b3acdd14565e0978bae791170626920c8e90f96e1fab41cbd8938b28ea11be ;;/);
  assert.match(pr,/212\) OLD_VERSION=1\.62; OLD_CODE=65; NEW_VERSION=1\.63; NEW_CODE=66 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.63\) RELEASE_PR=212 ;;/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.66 PR221 runs every E3 gate against the pinned official 1.65/68 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-layers\.test\.mjs/);
  // Historical mapping retained; current metadata checked by PR222 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(await read('../RELEASE_NOTES_v1.66.md'),/1\.65\/68/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 221/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  assert.match(pr,/221\) tag=v1\.65; checksum=ba36547bc860399ec961103a44a1a4556e7445354b82de401ca817f3e542c0bd ;;/);
  assert.match(pr,/221\) OLD_VERSION=1\.65; OLD_CODE=68; NEW_VERSION=1\.66; NEW_CODE=69 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.66\) RELEASE_PR=221 ;;/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.67 PR222 runs every E3 gate against the pinned official 1.66/69 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  // Historical mapping retained; current metadata checked by PR223 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(await read('../RELEASE_NOTES_v1.67.md'),/1\.66\/69/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 222/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  assert.match(pr,/222\) tag=v1\.66; checksum=301814fefa9d538fae63c9c955191a1100934a1b835ee62aeee45f81fa586550 ;;/);
  assert.match(pr,/222\) OLD_VERSION=1\.66; OLD_CODE=69; NEW_VERSION=1\.67; NEW_CODE=70 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.67\) RELEASE_PR=222 ;;/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.68 PR223 runs every E3 gate against the pinned official 1.67/70 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/employee-removal\.test\.js/);
  // Historical mapping retained; current version and package tested by PR229 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(await read('../RELEASE_NOTES_v1.68.md'),/1\.67\/70/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 223/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='0b62e2ff136fb36edc8bc20afa3bc5eb3a5d29fd4c352654da33b404ef0ca4fa';
  assert.ok(pr.includes('223) tag=v1.67; checksum='+checksum+' ;;'));
  assert.match(pr,/223\) OLD_VERSION=1\.67; OLD_CODE=70; NEW_VERSION=1\.68; NEW_CODE=71 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.68\) RELEASE_PR=223 ;;/);
  assert.ok(release.includes(checksum+'  $RUNNER_TEMP/app-release.apk'));
  assert.match(release,/test "\$LATEST_TAG" = "v1\.67"/);
  assert.match(release,/test "\$OLD_VERSION" = "1\.67"\s+test "\$OLD_CODE" = "70"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.69 PR229 runs every E3 gate against the pinned official 1.68/71 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/visible-trip-history-export\.test\.mjs/);
  // Historical mapping retained; current version and package tested by PR232 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  const notes=await read('../RELEASE_NOTES_v1.69.md');
  assert.match(notes,/1\.68\/71/);
  assert.match(notes,/nie jest pełną historią ani kopią zapasową/);
  assert.match(notes,/Bez usuwania historii, migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 229/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='af67c86f7b09a64ed8653cb48431d7801718591ca5c2e9c7890216c79de34792';
  assert.ok(pr.includes('229) tag=v1.68; checksum='+checksum+' ;;'));
  assert.match(pr,/229\) OLD_VERSION=1\.68; OLD_CODE=71; NEW_VERSION=1\.69; NEW_CODE=72 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.69\) RELEASE_PR=229 ;;/);
  assert.ok(release.includes(checksum+'  $RUNNER_TEMP/app-release.apk'));
  assert.match(release,/if \[ "\$\{\{ steps\.app_version\.outputs\.value \}\}" = "1\.69" \]; then\s+test "\$LATEST_TAG" = "v1\.68"\s+test "\$\{\{ steps\.app_version\.outputs\.code \}\}" = "72"/);
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.69" \]; then\s+test "\$OLD_VERSION" = "1\.68"\s+test "\$OLD_CODE" = "71"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.70 PR232 runs every E3 gate against the pinned official 1.69/72 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/settings-poll-layout\.test\.mjs/);
  // Historical mapping retained; current version and package tested by PR240 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  const notes=await read('../RELEASE_NOTES_v1.70.md');
  assert.match(notes,/1\.69\/72/);
  assert.match(notes,/odświeżania listy kont/);
  assert.match(notes,/Bez zmian w danych użytkowników, API ani GPS/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 232/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='b46bab4151a87301a483920acaf903832c0282d7c6a6b00de73e71d5c87fea9d';
  assert.ok(pr.includes('232) tag=v1.69; checksum='+checksum+' ;;'));
  assert.match(pr,/232\) OLD_VERSION=1\.69; OLD_CODE=72; NEW_VERSION=1\.70; NEW_CODE=73 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.70\) RELEASE_PR=232 ;;/);
  assert.ok(release.includes(checksum+'  $RUNNER_TEMP/app-release.apk'));
  assert.match(release,/if \[ "\$\{\{ steps\.app_version\.outputs\.value \}\}" = "1\.70" \]; then\s+test "\$LATEST_TAG" = "v1\.69"\s+test "\$\{\{ steps\.app_version\.outputs\.code \}\}" = "73"/);
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.70" \]; then\s+test "\$OLD_VERSION" = "1\.69"\s+test "\$OLD_CODE" = "72"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.71 PR240 runs every E3 gate against the pinned official 1.70/73 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/kamag-panels\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/kamag-view-model\.test\.mjs/);
  // Historical mapping retained; current version and package tested by PR241 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  const notes=await read('../RELEASE_NOTES_v1.71.md');
  assert.match(notes,/1\.70\/73/);
  assert.match(notes,/sprawdzenie oraz zapis konkretnej zmiany/);
  assert.match(notes,/Bez zmian API, danych, migracji bazy, GPS/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 240/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='a822a14fba413a97e84edacb1d69d8a140bf080e8ce4d0837a4efc66fa65d468';
  assert.ok(pr.includes('240) tag=v1.70; checksum='+checksum+' ;;'));
  assert.match(pr,/240\) OLD_VERSION=1\.70; OLD_CODE=73; NEW_VERSION=1\.71; NEW_CODE=74 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.71\) RELEASE_PR=240 ;;/);
  assert.ok(release.includes("          if [ \"${{ steps.app_version.outputs.value }}\" = \"1.71\" ]; then\n            test \"$LATEST_TAG\" = \"v1.70\"\n            test \"${{ steps.app_version.outputs.code }}\" = \"74\"\n            echo \"a822a14fba413a97e84edacb1d69d8a140bf080e8ce4d0837a4efc66fa65d468  $RUNNER_TEMP/app-release.apk\" | sha256sum --check\n          fi"));
  assert.match(release,/if \[ "\$\{\{ steps\.app_version\.outputs\.value \}\}" = "1\.71" \]; then\s+test "\$LATEST_TAG" = "v1\.70"\s+test "\$\{\{ steps\.app_version\.outputs\.code \}\}" = "74"/);
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.71" \]; then\s+test "\$OLD_VERSION" = "1\.70"\s+test "\$OLD_CODE" = "73"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.72 PR241 runs every E3 gate against the pinned official 1.71/74 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/kamag-panels\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/kamag-view-model\.test\.mjs/);
  // Historical mapping retained; current version and package tested by PR242 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  const notes=await read('../RELEASE_NOTES_v1.72.md');
  assert.match(notes,/1\.71\/74/);
  assert.match(notes,/dzienną 06:00–18:00 albo nocną 18:00–06:00/);
  assert.match(notes,/Bez migracji bazy, zmian głównego grafiku, dostępności pracowników, GPS/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 241/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='bb8d10987450944b5aef133bde405010bd6dd50145a0e2a4d195d9dd8b8e9819';
  assert.ok(pr.includes('241) tag=v1.71; checksum='+checksum+' ;;'));
  assert.match(pr,/241\) OLD_VERSION=1\.71; OLD_CODE=74; NEW_VERSION=1\.72; NEW_CODE=75 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.72\) RELEASE_PR=241 ;;/);
  assert.ok(release.includes("          if [ \"${{ steps.app_version.outputs.value }}\" = \"1.72\" ]; then\n            test \"$LATEST_TAG\" = \"v1.71\"\n            test \"${{ steps.app_version.outputs.code }}\" = \"75\"\n            echo \"bb8d10987450944b5aef133bde405010bd6dd50145a0e2a4d195d9dd8b8e9819  $RUNNER_TEMP/app-release.apk\" | sha256sum --check\n          fi"));
  assert.match(release,/if \[ "\$\{\{ steps\.app_version\.outputs\.value \}\}" = "1\.72" \]; then\s+test "\$LATEST_TAG" = "v1\.71"\s+test "\$\{\{ steps\.app_version\.outputs\.code \}\}" = "75"/);
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.72" \]; then\s+test "\$OLD_VERSION" = "1\.71"\s+test "\$OLD_CODE" = "74"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('official Android emulator uses the proven E3 runner, exact action, least-privilege KVM and preserves upgrade checks',async()=>{
  const fs=await import('node:fs/promises');
  const read=p=>fs.readFile(new URL(p,import.meta.url),'utf8');
  const release=await read('../../.github/workflows/build-apk.yml');
  const pr=await read('../../.github/workflows/pr-validation.yml');
  const step=(source,name)=>{
    const start=source.indexOf('      - name: '+name);
    assert.ok(start>=0,name);
    const stop=source.indexOf('\n      - name: ',start+1);
    return source.slice(start,stop>=0?stop:undefined);
  };
  const officialKvm=step(release,'Enable KVM for official Android emulator');
  const e3Kvm=step(pr,'Enable KVM for E3 Android emulator');
  assert.match(release,/^    runs-on: ubuntu-24\.04$/m);
  assert.match(pr,/runs-on: .*'ubuntu-24\.04'/);
  assert.equal(officialKvm.slice(officialKvm.indexOf('        run: |')),e3Kvm.slice(e3Kvm.indexOf('        run: |')));
  assert.match(officialKvm,/test -c \/dev\/kvm/);
  assert.match(officialKvm,/sudo setfacl -m "u:\$\(id -un\):rw" \/dev\/kvm/);
  assert.match(officialKvm,/test -r \/dev\/kvm && test -w \/dev\/kvm/);
  assert.match(officialKvm,/emulator -accel-check/);
  assert.doesNotMatch(officialKvm,/MODE="0666"|chmod|continue-on-error/);
  const official=step(release,'Install latest release and upgrade to current version on Android emulator');
  const e3=step(pr,'E3 Android emulator UI and persistence smoke');
  const fingerprint=source=>source.match(/uses: reactivecircus\/android-emulator-runner@[a-f0-9]{40}/)?.[0];
  assert.equal(fingerprint(official),'uses: reactivecircus/android-emulator-runner@a421e43855164a8197daf9d8d40fe71c6996bb0d');
  assert.equal(fingerprint(e3),fingerprint(official));
  const options=source=>source.slice(source.indexOf('        with:'),source.indexOf('          script:'));
  assert.equal(options(official),options(e3));
  assert.doesNotMatch(official,/ANDROID_I_WANT_MY_TCG|disable-linux-hw-accel: true|continue-on-error/);
  assert.ok(release.indexOf(officialKvm)<release.indexOf(official));
  assert.match(official,/adb shell cmd package list packages/);
  assert.ok(official.includes('adb install "$RUNNER_TEMP/latest-grafik-pracy.apk"'));
  assert.ok(official.includes('adb install -r "$GITHUB_WORKSPACE/GrafikPracy_Final/android/app/build/outputs/apk/release/app-release.apk"'));
  assert.match(official,/adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=/);
  assert.match(official,/adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=/);
  assert.match(e3,/e3-android-smoke\.py/);
  const script=await read('../scripts/e3-android-smoke.py');
  assert.match(script,/Emulator network isolation verified/);
  assert.match(script,/install_apk\(sys\.argv\[1\], "-g"\)/);
  assert.match(script,/install_apk\(sys\.argv\[2\], "-r"\)/);
  assert.match(script,/assert snapshot\(\) == expected, "In-place APK install or UI flow modified persisted schedule or preferences"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
});

// PR242's workflow-only rehearsal passed on 1.71/74 -> 1.72/75; current gate exercises the new signed baseline before release.
test('GP 1.73 PR242 runs every E3 gate against the pinned official 1.72/75 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/kamag-panels\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/kamag-view-model\.test\.mjs/);
  // Historical mapping retained; current version and package tested by PR252 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  const notes=await read('../RELEASE_NOTES_v1.73.md');
  assert.match(notes,/1\.72\/75/);
  assert.match(notes,/Ubuntu 24\.04 z akceleracją KVM/);
  assert.match(notes,/Bez zmian funkcji aplikacji, API, danych, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 242/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='c3dc1126b0dd81ffc9fe6e0ee918a9d63cefd1f51ef6fe2d4d9793217b24a3f5';
  assert.ok(pr.includes('242) tag=v1.72; checksum='+checksum+' ;;'));
  assert.match(pr,/242\) OLD_VERSION=1\.72; OLD_CODE=75; NEW_VERSION=1\.73; NEW_CODE=76 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.73\) RELEASE_PR=242 ;;/);
  assert.ok(release.includes("          if [ \"${{ steps.app_version.outputs.value }}\" = \"1.73\" ]; then\n            test \"$LATEST_TAG\" = \"v1.72\"\n            test \"${{ steps.app_version.outputs.code }}\" = \"76\"\n            echo \"c3dc1126b0dd81ffc9fe6e0ee918a9d63cefd1f51ef6fe2d4d9793217b24a3f5  $RUNNER_TEMP/app-release.apk\" | sha256sum --check\n          fi"));
  assert.match(release,/if \[ "\$\{\{ steps\.app_version\.outputs\.value \}\}" = "1\.73" \]; then\s+test "\$LATEST_TAG" = "v1\.72"\s+test "\$\{\{ steps\.app_version\.outputs\.code \}\}" = "76"/);
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.73" \]; then\s+test "\$OLD_VERSION" = "1\.72"\s+test "\$OLD_CODE" = "75"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "242" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=76" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.73"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});


test('GP 1.74 PR252 runs every E3 gate against the pinned official 1.73/76 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-layers\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/kamag-view-model\.test\.mjs/);
  // Historical mapping retained; current version and package tested by PR253 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  const notes=await read('../RELEASE_NOTES_v1.74.md');
  assert.match(notes,/1\.73\/76/);
  assert.match(notes,/zmianie czasu/);
  assert.match(notes,/Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) assert.match(line,/github\.event\.pull_request\.number == 252/);
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='93bdfe939d4400a0eee2a2c525c30cc4cf938866eacacfce8a6ba575d3f27444';
  assert.ok(pr.includes('252) tag=v1.73; checksum='+checksum+' ;;'));
  assert.match(pr,/252\) OLD_VERSION=1\.73; OLD_CODE=76; NEW_VERSION=1\.74; NEW_CODE=77 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.74\) RELEASE_PR=252 ;;/);
  assert.ok(release.includes("          if [ \"${{ steps.app_version.outputs.value }}\" = \"1.74\" ]; then\n            test \"$LATEST_TAG\" = \"v1.73\"\n            test \"${{ steps.app_version.outputs.code }}\" = \"77\"\n            echo \"93bdfe939d4400a0eee2a2c525c30cc4cf938866eacacfce8a6ba575d3f27444  $RUNNER_TEMP/app-release.apk\" | sha256sum --check\n          fi"));
  assert.match(release,/if \[ "\$\{\{ steps\.app_version\.outputs\.value \}\}" = "1\.74" \]; then\s+test "\$LATEST_TAG" = "v1\.73"\s+test "\$\{\{ steps\.app_version\.outputs\.code \}\}" = "77"/);
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.74" \]; then\s+test "\$OLD_VERSION" = "1\.73"\s+test "\$OLD_CODE" = "76"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "252" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=77" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.74"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});



test('GP 1.75 PR253 runs every E3 gate against the pinned official 1.74/77 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR254 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/public-schedule-view\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.75.md');
  assert.match(notes,/1\.74\/77/);
  assert.match(notes,/publiczny grafik/i);
  assert.match(notes,/Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) for (const number of [232,240,241,242,252,253]) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='02a8ccf5a5507a760677a7acdc523ba748e15282bc115db7bc575f553f86342d';
  assert.ok(pr.includes('253) tag=v1.74; checksum='+checksum+' ;;'));
  assert.match(pr,/253\) OLD_VERSION=1\.74; OLD_CODE=77; NEW_VERSION=1\.75; NEW_CODE=78 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.75\) RELEASE_PR=253 ;;/);
  assert.equal(release.split('1.75) RELEASE_PR=253 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.75" ]; then\n            test "$LATEST_TAG" = "v1.74"\n            test "${{ steps.app_version.outputs.code }}" = "78"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.75" \]; then\s+test "\$OLD_VERSION" = "1\.74"\s+test "\$OLD_CODE" = "77"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "253" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=78" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.75"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});


test('GP 1.76 PR254 runs every E3 gate against the pinned official 1.75/78 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR257 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/public-schedule-view\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.76.md');
  assert.match(notes,/1\.75\/78/);
  assert.match(notes,/grafik główny/i);
  assert.match(notes,/Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) for (const number of [232,240,241,242,252,253,254]) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='1e7a740f5e6e401ea6687d45cc1ce98ba678575c174628409dbc67096388d975';
  assert.ok(pr.includes('254) tag=v1.75; checksum='+checksum+' ;;'));
  assert.match(pr,/254\) OLD_VERSION=1\.75; OLD_CODE=78; NEW_VERSION=1\.76; NEW_CODE=79 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.76\) RELEASE_PR=254 ;;/);
  assert.equal(release.split('1.76) RELEASE_PR=254 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.76" ]; then\n            test "$LATEST_TAG" = "v1.75"\n            test "${{ steps.app_version.outputs.code }}" = "79"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.76" \]; then\s+test "\$OLD_VERSION" = "1\.75"\s+test "\$OLD_CODE" = "78"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "254" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=79" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.76"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});


test('GP 1.77 PR257 runs every E3 gate against the pinned official 1.76/79 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR259 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/public-schedule-view\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.77.md');
  assert.match(notes,/1\.76\/79/);
  assert.match(notes,/Widok grafiku/);
  assert.match(notes,/wylogowani/);
  assert.match(notes,/potwierdzeni/);
  assert.match(notes,/Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) for (const number of [232,240,241,242,252,253,254,257]) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='811af2fbf75f5fb29f59c0eb0b9735e01aa2856a014adbb95ec267e0916cf850';
  assert.ok(pr.includes('257) tag=v1.76; checksum='+checksum+' ;;'));
  assert.match(pr,/257\) OLD_VERSION=1\.76; OLD_CODE=79; NEW_VERSION=1\.77; NEW_CODE=80 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.77\) RELEASE_PR=257 ;;/);
  assert.equal(release.split('1.77) RELEASE_PR=257 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.77" ]; then\n            test "$LATEST_TAG" = "v1.76"\n            test "${{ steps.app_version.outputs.code }}" = "80"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.77" \]; then\s+test "\$OLD_VERSION" = "1\.76"\s+test "\$OLD_CODE" = "79"\s+fi/);
  assert.match(release,/HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "257" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=80" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.77"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.78 PR259 runs every E3 gate against the pinned official 1.77/80 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR261 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/public-schedule-view\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.78.md');
  assert.match(notes,/1\.77\/80/);
  assert.match(notes,/Widok grafiku/);
  assert.match(notes,/ustawień/);
  assert.match(notes,/rewizji/);
  assert.match(notes,/Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) for (const number of [232,240,241,242,252,253,254,257,259]) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='581d028bbe33064d1f9dc6141b0d8cf4b8d3e3d9ccc37adc3dc4c9053a4b5a5b';
  assert.ok(pr.includes('259) tag=v1.77; checksum='+checksum+' ;;'));
  assert.match(pr,/259\) OLD_VERSION=1\.77; OLD_CODE=80; NEW_VERSION=1\.78; NEW_CODE=81 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.78\) RELEASE_PR=259 ;;/);
  assert.equal(release.split('1.78) RELEASE_PR=259 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.78" ]; then\n            test "$LATEST_TAG" = "v1.77"\n            test "${{ steps.app_version.outputs.code }}" = "81"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.78" \]; then\s+test "\$OLD_VERSION" = "1\.77"\s+test "\$OLD_CODE" = "80"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "259" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=81" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.78"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});


test('GP 1.79 PR261 runs every E3 gate against the pinned official 1.78/81 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR263 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/public-schedule-view\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.79.md');
  assert.match(notes,/1\.78\/81/);
  assert.match(notes,/Osobisty grafik/);
  assert.match(notes,/KAMAG/);
  assert.match(notes,/ponumerowane/);
  assert.match(notes,/Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) for (const number of [232,240,241,242,252,253,254,257,259,261]) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='bfb7437aadecea90037c23effaac2350f4b41a5f0114fc9e6ce7802fa98a3cd8';
  assert.ok(pr.includes('261) tag=v1.78; checksum='+checksum+' ;;'));
  assert.match(pr,/261\) OLD_VERSION=1\.78; OLD_CODE=81; NEW_VERSION=1\.79; NEW_CODE=82 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.79\) RELEASE_PR=261 ;;/);
  assert.equal(release.split('1.79) RELEASE_PR=261 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.79" ]; then\n            test "$LATEST_TAG" = "v1.78"\n            test "${{ steps.app_version.outputs.code }}" = "82"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.79" \]; then\s+test "\$OLD_VERSION" = "1\.78"\s+test "\$OLD_CODE" = "81"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "261" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=82" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.79"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});


test('GP 1.80 PR263 runs every E3 gate against the pinned official 1.79/82 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR264 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/public-schedule-view\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.80.md');
  assert.match(notes,/1\.79\/82/);
  assert.match(notes,/Publiczny grafik/);
  assert.match(notes,/odczyt/);
  assert.match(notes,/ponowienia/);
  assert.match(notes,/Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) for (const number of [232,240,241,242,252,253,254,257,259,261,263]) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='e2fd55239368a01d4f7e9b14845eb04796e6586f81911901637c27c60cadfb6b';
  assert.ok(pr.includes('263) tag=v1.79; checksum='+checksum+' ;;'));
  assert.match(pr,/263\) OLD_VERSION=1\.79; OLD_CODE=82; NEW_VERSION=1\.80; NEW_CODE=83 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.80\) RELEASE_PR=263 ;;/);
  assert.equal(release.split('1.80) RELEASE_PR=263 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.80" ]; then\n            test "$LATEST_TAG" = "v1.79"\n            test "${{ steps.app_version.outputs.code }}" = "83"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.80" \]; then\s+test "\$OLD_VERSION" = "1\.79"\s+test "\$OLD_CODE" = "82"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "263" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=83" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.80"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});


test('GP 1.81 PR264 runs every E3 gate against the pinned official 1.80/83 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR265 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/public-schedule-view\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.81.md');
  assert.match(notes,/1\.80\/83/);
  assert.match(notes,/Raporty WhatsApp/);
  assert.match(notes,/odczyt/);
  assert.match(notes,/na jedną aktywną subskrypcję/);
  assert.match(notes,/Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) for (const number of [232,240,241,242,252,253,254,257,259,261,263,264]) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='8ef5bb01b55883c2f2739c198dc0c8c2bf8a74c70022a0f5754b3656b360c817';
  assert.ok(pr.includes('264) tag=v1.80; checksum='+checksum+' ;;'));
  assert.match(pr,/264\) OLD_VERSION=1\.80; OLD_CODE=83; NEW_VERSION=1\.81; NEW_CODE=84 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.81\) RELEASE_PR=264 ;;/);
  assert.equal(release.split('1.81) RELEASE_PR=264 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.81" ]; then\n            test "$LATEST_TAG" = "v1.80"\n            test "${{ steps.app_version.outputs.code }}" = "84"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.81" \]; then\s+test "\$OLD_VERSION" = "1\.80"\s+test "\$OLD_CODE" = "83"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "264" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=84" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.81"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});


test('GP 1.82 PR265 runs every E3 gate against the pinned official 1.81/84 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR195 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/public-schedule-view\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.82.md');
  assert.match(notes,/1\.81\/84/);
  assert.match(notes,/Osobisty tydzień/);
  assert.match(notes,/pełne przedziały KAMAG/);
  assert.match(notes,/JPG i PDF/);
  assert.match(notes,/Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) for (const number of [232,240,241,242,252,253,254,257,259,261,263,264,265]) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='9b1788635d85111cc0ff1eb88e4d6e87a99643f1bdcaff6eb81cae4bea58ff87';
  assert.ok(pr.includes('265) tag=v1.81; checksum='+checksum+' ;;'));
  assert.match(pr,/265\) OLD_VERSION=1\.81; OLD_CODE=84; NEW_VERSION=1\.82; NEW_CODE=85 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.82\) RELEASE_PR=265 ;;/);
  assert.equal(release.split('1.82) RELEASE_PR=265 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.82" ]; then\n            test "$LATEST_TAG" = "v1.81"\n            test "${{ steps.app_version.outputs.code }}" = "85"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.82" \]; then\s+test "\$OLD_VERSION" = "1\.81"\s+test "\$OLD_CODE" = "84"\s+fi/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "265" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=85" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.82"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});


test('GP 1.83 PR195 runs every E3 gate against the pinned official 1.82/85 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR196 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/public-schedule-view\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.83.md');
  assert.match(notes,/1\.82\/85/);
  assert.match(notes,/Wspólny system tygodniowy/);
  assert.match(notes,/8, 10 lub 12 godzin/);
  assert.match(notes,/naprawę wszystkich niespójnych zmian/);
  assert.match(notes,/walidację interfejsu/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  for (const line of conditions) for (const number of [232,240,241,242,252,253,254,257,259,261,263,264,265,195]) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='47363582ae736e9fa488c2bababf1e607e43bec35bc0d5611e442c422b27b629';
  assert.ok(pr.includes('195) tag=v1.82; checksum='+checksum+' ;;'));
  assert.match(pr,/195\) OLD_VERSION=1\.82; OLD_CODE=85; NEW_VERSION=1\.83; NEW_CODE=86 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.83\) RELEASE_PR=195 ;;/);
  assert.equal(release.split('1.83) RELEASE_PR=195 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.83" ]; then\n            test "$LATEST_TAG" = "v1.82"\n            test "${{ steps.app_version.outputs.code }}" = "86"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.83" \]; then\s+test "\$OLD_VERSION" = "1\.82"\s+test "\$OLD_CODE" = "85"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.84" \]; then\s+test "\$OLD_VERSION" = "1\.83"\s+test "\$OLD_CODE" = "86"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.85" \]; then\s+test "\$OLD_VERSION" = "1\.84"\s+test "\$OLD_CODE" = "87"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.86" \]; then\s+test "\$OLD_VERSION" = "1\.85"\s+test "\$OLD_CODE" = "88"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.87" \]; then\s+test "\$OLD_VERSION" = "1\.86"\s+test "\$OLD_CODE" = "89"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.88" \]; then\s+test "\$OLD_VERSION" = "1\.87"\s+test "\$OLD_CODE" = "90"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.89" \]; then\s+test "\$OLD_VERSION" = "1\.88"\s+test "\$OLD_CODE" = "91"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.90" \]; then\s+test "\$OLD_VERSION" = "1\.89"\s+test "\$OLD_CODE" = "92"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.91" \]; then\s+test "\$OLD_VERSION" = "1\.90"\s+test "\$OLD_CODE" = "93"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "195" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=86" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.83"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.84 PR196 runs every E3 gate against the pinned official 1.83/86 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR267 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  const notes=await read('../RELEASE_NOTES_v1.84.md');
  assert.match(notes,/1\.83\/86/);
  assert.match(notes,/Centralna walidacja planu tygodniowego/);
  assert.match(notes,/8, 10 lub 12 godzin/);
  assert.match(notes,/historyczne niezgodności/);
  assert.match(notes,/Nie wprowadzamy zmian stawek/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='131235e953ec96855055b8d120fdbaaf4d43a9b137644882282ea70de5d20879';
  assert.ok(pr.includes('196) tag=v1.83; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59781455"'));
  assert.match(pr,/196\) OLD_VERSION=1\.83; OLD_CODE=86; NEW_VERSION=1\.84; NEW_CODE=87 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.84\) RELEASE_PR=196 ;;/);
  assert.equal(release.split('1.84) RELEASE_PR=196 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.84" ]; then\n            test "$LATEST_TAG" = "v1.83"\n            test "${{ steps.app_version.outputs.code }}" = "87"'));
  assert.ok(release.includes('test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59781455"'));
  assert.ok(release.includes('echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.84" \]; then\s+test "\$OLD_VERSION" = "1\.83"\s+test "\$OLD_CODE" = "86"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.85" \]; then\s+test "\$OLD_VERSION" = "1\.84"\s+test "\$OLD_CODE" = "87"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.86" \]; then\s+test "\$OLD_VERSION" = "1\.85"\s+test "\$OLD_CODE" = "88"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.87" \]; then\s+test "\$OLD_VERSION" = "1\.86"\s+test "\$OLD_CODE" = "89"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.88" \]; then\s+test "\$OLD_VERSION" = "1\.87"\s+test "\$OLD_CODE" = "90"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.89" \]; then\s+test "\$OLD_VERSION" = "1\.88"\s+test "\$OLD_CODE" = "91"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.90" \]; then\s+test "\$OLD_VERSION" = "1\.89"\s+test "\$OLD_CODE" = "92"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.91" \]; then\s+test "\$OLD_VERSION" = "1\.90"\s+test "\$OLD_CODE" = "93"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "196" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=87" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.84"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.85 PR267 runs every E3 gate against the pinned official 1.84/87 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR268 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/history-vehicle-selection\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.85.md');
  assert.match(notes,/1\.84\/87/);
  assert.match(notes,/Mapa floty WWW pokazuje wszystkie pojazdy/);
  assert.match(notes,/Wybór pojazdu do historii tras pozostaje niezależny/);
  assert.match(notes,/Nie zmieniamy uprawnień, API/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='5a0f324aadeee8226fa7ddc595fd3cd01d8ff5b105a8bb705ea5769f089421bb';
  assert.ok(pr.includes('267) tag=v1.84; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "267" ]; then\n            # Official baseline asset 982624182, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59781455"\n          fi'));
  assert.match(pr,/267\) OLD_VERSION=1\.84; OLD_CODE=87; NEW_VERSION=1\.85; NEW_CODE=88 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.85\) RELEASE_PR=267 ;;/);
  assert.equal(release.split('1.85) RELEASE_PR=267 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.85" ]; then\n            test "$LATEST_TAG" = "v1.84"\n            test "${{ steps.app_version.outputs.code }}" = "88"\n            # Official baseline asset 982624182, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59781455"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.85" \]; then\s+test "\$OLD_VERSION" = "1\.84"\s+test "\$OLD_CODE" = "87"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.86" \]; then\s+test "\$OLD_VERSION" = "1\.85"\s+test "\$OLD_CODE" = "88"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.87" \]; then\s+test "\$OLD_VERSION" = "1\.86"\s+test "\$OLD_CODE" = "89"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.88" \]; then\s+test "\$OLD_VERSION" = "1\.87"\s+test "\$OLD_CODE" = "90"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.89" \]; then\s+test "\$OLD_VERSION" = "1\.88"\s+test "\$OLD_CODE" = "91"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.90" \]; then\s+test "\$OLD_VERSION" = "1\.89"\s+test "\$OLD_CODE" = "92"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.91" \]; then\s+test "\$OLD_VERSION" = "1\.90"\s+test "\$OLD_CODE" = "93"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "267" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=88" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.85"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.86 PR268 runs every E3 gate against the pinned official 1.85/88 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR272 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/history-vehicle-selection\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.86.md');
  assert.match(notes,/1\.85\/88/);
  assert.match(notes,/Ślad bieżącej zmiany na mapie live WWW i Android/);
  assert.match(notes,/06:00–14:00 i 14:00–22:00/);
  assert.match(notes,/Bez zmian API, uprawnień, bazy, KAMAG/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='3698dc41adade2eb6b27aae6b6bce052a19225f6d90247db4d1b8968521f617e';
  assert.ok(pr.includes('268) tag=v1.85; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "268" ]; then\n            # Official baseline asset 982815838, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59781447"\n          fi'));
  assert.match(pr,/268\) OLD_VERSION=1\.85; OLD_CODE=88; NEW_VERSION=1\.86; NEW_CODE=89 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.86\) RELEASE_PR=268 ;;/);
  assert.equal(release.split('1.86) RELEASE_PR=268 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.86" ]; then\n            test "$LATEST_TAG" = "v1.85"\n            test "${{ steps.app_version.outputs.code }}" = "89"\n            # Official baseline asset 982815838, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59781447"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.86" \]; then\s+test "\$OLD_VERSION" = "1\.85"\s+test "\$OLD_CODE" = "88"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.87" \]; then\s+test "\$OLD_VERSION" = "1\.86"\s+test "\$OLD_CODE" = "89"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.88" \]; then\s+test "\$OLD_VERSION" = "1\.87"\s+test "\$OLD_CODE" = "90"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.89" \]; then\s+test "\$OLD_VERSION" = "1\.88"\s+test "\$OLD_CODE" = "91"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.90" \]; then\s+test "\$OLD_VERSION" = "1\.89"\s+test "\$OLD_CODE" = "92"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.91" \]; then\s+test "\$OLD_VERSION" = "1\.90"\s+test "\$OLD_CODE" = "93"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "268" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=89" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.86"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.87 PR269 runs every E3 gate against the pinned official 1.86/89 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR272 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.87.md');
  assert.match(notes,/1\.86\/89/);
  assert.match(notes,/Pełne daty propozycji zamian/);
  assert.match(notes,/data nieznana/);
  assert.match(notes,/Bez zmian API, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='174245e8ddbc8b3bad55d10534a2da5a6771cd8f3020287de5ce504c324269aa';
  assert.ok(pr.includes('269) tag=v1.86; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "269" ]; then\n            # Official baseline asset 982996564, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59781471"\n          fi'));
  assert.match(pr,/269\) OLD_VERSION=1\.86; OLD_CODE=89; NEW_VERSION=1\.87; NEW_CODE=90 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.87\) RELEASE_PR=269 ;;/);
  assert.equal(release.split('1.87) RELEASE_PR=269 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.87" ]; then\n            test "$LATEST_TAG" = "v1.86"\n            test "${{ steps.app_version.outputs.code }}" = "90"\n            # Official baseline asset 982996564, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59781471"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.87" \]; then\s+test "\$OLD_VERSION" = "1\.86"\s+test "\$OLD_CODE" = "89"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.88" \]; then\s+test "\$OLD_VERSION" = "1\.87"\s+test "\$OLD_CODE" = "90"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.89" \]; then\s+test "\$OLD_VERSION" = "1\.88"\s+test "\$OLD_CODE" = "91"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.90" \]; then\s+test "\$OLD_VERSION" = "1\.89"\s+test "\$OLD_CODE" = "92"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.91" \]; then\s+test "\$OLD_VERSION" = "1\.90"\s+test "\$OLD_CODE" = "93"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "269" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=90" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.87"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.88 PR270 runs every E3 gate against the pinned official 1.87/90 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR272 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.88.md');
  assert.match(notes,/1\.87\/90/);
  assert.match(notes,/KAMAG/);
  assert.match(notes,/ponownie/);
  assert.match(notes,/Bez zmian API, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='76b98ba24fc4e0c3bfd32ee29ec7a518fb94491efa3720d941514a21508e3ffb';
  assert.ok(pr.includes('270) tag=v1.87; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "270" ]; then\n            # Official baseline asset 983202001, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59782015"\n          fi'));
  assert.match(pr,/270\) OLD_VERSION=1\.87; OLD_CODE=90; NEW_VERSION=1\.88; NEW_CODE=91 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.88\) RELEASE_PR=270 ;;/);
  assert.equal(release.split('1.88) RELEASE_PR=270 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.88" ]; then\n            test "$LATEST_TAG" = "v1.87"\n            test "${{ steps.app_version.outputs.code }}" = "91"\n            # Official baseline asset 983202001, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59782015"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.88" \]; then\s+test "\$OLD_VERSION" = "1\.87"\s+test "\$OLD_CODE" = "90"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.89" \]; then\s+test "\$OLD_VERSION" = "1\.88"\s+test "\$OLD_CODE" = "91"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.90" \]; then\s+test "\$OLD_VERSION" = "1\.89"\s+test "\$OLD_CODE" = "92"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.91" \]; then\s+test "\$OLD_VERSION" = "1\.90"\s+test "\$OLD_CODE" = "93"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "270" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=91" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.88"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.89 PR272 runs every E3 gate against the pinned official 1.88/91 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR273 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.89.md');
  assert.match(notes,/1\.88\/91/);
  assert.match(notes,/KAMAG/);
  assert.match(notes,/ponownie/);
  assert.match(notes,/Bez zmian API, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='74d64e0cbca70f39c1771a36858830ce56f56bdf7667beb27291f2dcf2a62d7a';
  assert.ok(pr.includes('272) tag=v1.88; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "272" ]; then\n            # Official baseline asset 986513652, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59783015"\n          fi'));
  assert.match(pr,/272\) OLD_VERSION=1\.88; OLD_CODE=91; NEW_VERSION=1\.89; NEW_CODE=92 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.89\) RELEASE_PR=272 ;;/);
  assert.equal(release.split('1.89) RELEASE_PR=272 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.89" ]; then\n            test "$LATEST_TAG" = "v1.88"\n            test "${{ steps.app_version.outputs.code }}" = "92"\n            # Official baseline asset 986513652, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59783015"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.89" \]; then\s+test "\$OLD_VERSION" = "1\.88"\s+test "\$OLD_CODE" = "91"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.90" \]; then\s+test "\$OLD_VERSION" = "1\.89"\s+test "\$OLD_CODE" = "92"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.91" \]; then\s+test "\$OLD_VERSION" = "1\.90"\s+test "\$OLD_CODE" = "93"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "272" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=92" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.89"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.90 PR273 runs every E3 gate against the pinned official 1.89/92 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR271 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.90.md');
  assert.match(notes,/1\.89\/92/);
  assert.match(notes,/głównej tabeli grafiku/);
  assert.match(notes,/bez osobnej rozpiski/);
  assert.match(notes,/Bez eksportu prywatnej warstwy/);
  assert.match(notes,/KAMAG/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='35f8d0ca678a892eaf25d0cf9ab42752b88d71e9c1234362bd385aeeae8c0f57';
  assert.ok(pr.includes('273) tag=v1.89; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "273" ]; then\n            # Official baseline asset 986970522, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59786703"\n          fi'));
  assert.match(pr,/273\) OLD_VERSION=1\.89; OLD_CODE=92; NEW_VERSION=1\.90; NEW_CODE=93 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.90\) RELEASE_PR=273 ;;/);
  assert.equal(release.split('1.90) RELEASE_PR=273 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.90" ]; then\n            test "$LATEST_TAG" = "v1.89"\n            test "${{ steps.app_version.outputs.code }}" = "93"\n            # Official baseline asset 986970522, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59786703"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.90" \]; then\s+test "\$OLD_VERSION" = "1\.89"\s+test "\$OLD_CODE" = "92"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.91" \]; then\s+test "\$OLD_VERSION" = "1\.90"\s+test "\$OLD_CODE" = "93"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "273" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=93" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.90"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.91 PR271 runs every E3 gate against the pinned official 1.90/93 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR274 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.91.md');
  assert.match(notes,/1\.90\/93/);
  assert.match(notes,/czterech globalnych odczytów/);
  assert.match(notes,/A→B→A/);
  assert.match(notes,/KAMAG/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='fbd581a0632b2f7241f89a3da91278c3d82f5492c40af3d77a7c984a025e21f9';
  assert.ok(pr.includes('271) tag=v1.90; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "271" ]; then\n            # Official baseline asset 987174901, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59788747"\n          fi'));
  assert.match(pr,/271\) OLD_VERSION=1\.90; OLD_CODE=93; NEW_VERSION=1\.91; NEW_CODE=94 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.91\) RELEASE_PR=271 ;;/);
  assert.equal(release.split('1.91) RELEASE_PR=271 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.91" ]; then\n            test "$LATEST_TAG" = "v1.90"\n            test "${{ steps.app_version.outputs.code }}" = "94"\n            # Official baseline asset 987174901, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59788747"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.91" \]; then\s+test "\$OLD_VERSION" = "1\.90"\s+test "\$OLD_CODE" = "93"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "271" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=94" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.91"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.92 PR274 runs every E3 gate against the pinned official 1.91/94 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR275 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.92.md');
  assert.match(notes,/1\.91\/94/);
  assert.match(notes,/Dzień \| I ZMIANA \| II ZMIANA/);
  assert.match(notes,/kolejnymi tygodniami jeden pod drugim/);
  assert.match(notes,/tygodniowy JPG\/PDF pozostaje bez zmian/);
  assert.match(notes,/KAMAG/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='a666f8cb848944b4b24384797753b1275001ca7cbd2c967e42ab5336bece5c75';
  assert.ok(pr.includes('274) tag=v1.91; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "274" ]; then\n            # Official baseline asset 987294213, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59791783"\n          fi'));
  assert.match(pr,/274\) OLD_VERSION=1\.91; OLD_CODE=94; NEW_VERSION=1\.92; NEW_CODE=95 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.92\) RELEASE_PR=274 ;;/);
  assert.equal(release.split('1.92) RELEASE_PR=274 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.92" ]; then\n            test "$LATEST_TAG" = "v1.91"\n            test "${{ steps.app_version.outputs.code }}" = "95"\n            # Official baseline asset 987294213, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59791783"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.92" \]; then\s+test "\$OLD_VERSION" = "1\.91"\s+test "\$OLD_CODE" = "94"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "274" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=95" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.92"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.93 PR275 runs every E3 gate against the pinned official 1.92/95 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR277 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.93.md');
  assert.match(notes,/1\.92\/95/);
  assert.match(notes,/po potwierdzeniu uprawnień/);
  assert.match(notes,/ręczne wyłączenie/);
  assert.match(notes,/bez rozszerzania uprawnień/);
  assert.match(notes,/KAMAG/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='2406c61685f67352e19c4fccefce94989353bb00521731f0e92693671ae7cb3d';
  assert.ok(pr.includes('275) tag=v1.92; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "275" ]; then\n            # Official baseline asset 987403254, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59796695"\n          fi'));
  assert.match(pr,/275\) OLD_VERSION=1\.92; OLD_CODE=95; NEW_VERSION=1\.93; NEW_CODE=96 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.93\) RELEASE_PR=275 ;;/);
  assert.equal(release.split('1.93) RELEASE_PR=275 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.93" ]; then\n            test "$LATEST_TAG" = "v1.92"\n            test "${{ steps.app_version.outputs.code }}" = "96"\n            # Official baseline asset 987403254, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59796695"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.93" \]; then\s+test "\$OLD_VERSION" = "1\.92"\s+test "\$OLD_CODE" = "95"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "275" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=96" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.93"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.94 PR277 runs every E3 gate against the pinned official 1.93/96 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR278 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.94.md');
  assert.match(notes,/1\.93\/96/);
  assert.match(notes,/KAMAG/);
  assert.match(notes,/fioletowe kafelki planu/);
  assert.match(notes,/niebieskie kafelki wykonania/);
  assert.match(notes,/wybranym pracowniku/);
  assert.match(notes,/tydzień, dwa tygodnie i miesiąc/);
  assert.match(notes,/bez podwójnego wyświetlania/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='429959f4661310cd22909dc693954c5cf258281c87e4b0c14c781d5fb8c9b43d';
  assert.ok(pr.includes('277) tag=v1.93; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "277" ]; then\n            # Official baseline asset 987528448, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59800619"\n          fi'));
  assert.match(pr,/277\) OLD_VERSION=1\.93; OLD_CODE=96; NEW_VERSION=1\.94; NEW_CODE=97 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.94\) RELEASE_PR=277 ;;/);
  assert.equal(release.split('1.94) RELEASE_PR=277 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.94" ]; then\n            test "$LATEST_TAG" = "v1.93"\n            test "${{ steps.app_version.outputs.code }}" = "97"\n            # Official baseline asset 987528448, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59800619"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.94" \]; then\s+test "\$OLD_VERSION" = "1\.93"\s+test "\$OLD_CODE" = "96"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "277" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=97" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.94"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.95 PR278 runs every E3 gate against the pinned official 1.94/97 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR276 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.95.md');
  assert.match(notes,/1\.94\/97/);
  assert.match(notes,/MOJE/);
  assert.match(notes,/oryginalne zdjęcie/);
  assert.match(notes,/Androidzie i WWW/);
  assert.match(notes,/powraca dotychczasowe tło/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/moje-visuals\.test\.js/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='4a2c022fa68369c502840821cf964ee537bb57aba2c5497548d3cba720284e76';
  assert.ok(pr.includes('278) tag=v1.94; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "278" ]; then\n            # Official baseline asset 987870314, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "59810435"\n          fi'));
  assert.match(pr,/278\) OLD_VERSION=1\.94; OLD_CODE=97; NEW_VERSION=1\.95; NEW_CODE=98 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.95\) RELEASE_PR=278 ;;/);
  assert.equal(release.split('1.95) RELEASE_PR=278 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.95" ]; then\n            test "$LATEST_TAG" = "v1.94"\n            test "${{ steps.app_version.outputs.code }}" = "98"\n            # Official baseline asset 987870314, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "59810435"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.95" \]; then\s+test "\$OLD_VERSION" = "1\.94"\s+test "\$OLD_CODE" = "97"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "278" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=98" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.95"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.96 PR276 runs every E3 gate against the pinned official 1.95/98 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR279 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.96.md');
  assert.match(notes,/1\.95\/98/);
  assert.match(notes,/Teraz/);
  assert.match(notes,/jedno fizyczne zapytanie/);
  assert.match(notes,/Androidzie i WWW/);
  assert.match(notes,/bez dodatkowych odczytów/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/now-dashboard-polling\.test\.js/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='876f165d2a83227700768686327b63d2e60eb4065cc9d135b15a457f6d51946d';
  assert.ok(pr.includes('276) tag=v1.95; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "276" ]; then\n            # Official baseline asset 988052849, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61219463"\n          fi'));
  assert.match(pr,/276\) OLD_VERSION=1\.95; OLD_CODE=98; NEW_VERSION=1\.96; NEW_CODE=99 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.96\) RELEASE_PR=276 ;;/);
  assert.equal(release.split('1.96) RELEASE_PR=276 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.96" ]; then\n            test "$LATEST_TAG" = "v1.95"\n            test "${{ steps.app_version.outputs.code }}" = "99"\n            # Official baseline asset 988052849, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61219463"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.96" \]; then\s+test "\$OLD_VERSION" = "1\.95"\s+test "\$OLD_CODE" = "98"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "276" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=99" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.96"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.97 PR279 runs every E3 gate against the pinned official 1.96/99 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR280 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.97.md');
  assert.match(notes,/1\.96\/99/);
  assert.match(notes,/jeden pełny kafelek KAMAG/);
  assert.match(notes,/MOJE/);
  assert.match(notes,/niebieski i pomarańczowy/);
  assert.match(notes,/fioletowy ślad/);
  assert.match(notes,/dopasowanie WWW/);
  assert.match(notes,/kolizji/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='af691a8d24f967c11fb7507ac25b6d7890523ec787949cdc530b92d2c77f47bc';
  assert.ok(pr.includes('279) tag=v1.96; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "279" ]; then\n            # Official baseline asset 988171846, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61222403"\n          fi'));
  assert.match(pr,/279\) OLD_VERSION=1\.96; OLD_CODE=99; NEW_VERSION=1\.97; NEW_CODE=100 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.97\) RELEASE_PR=279 ;;/);
  assert.equal(release.split('1.97) RELEASE_PR=279 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.97" ]; then\n            test "$LATEST_TAG" = "v1.96"\n            test "${{ steps.app_version.outputs.code }}" = "100"\n            # Official baseline asset 988171846, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61222403"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.97" \]; then\s+test "\$OLD_VERSION" = "1\.96"\s+test "\$OLD_CODE" = "99"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "279" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=100" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.97"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.98 PR280 runs every E3 gate against the pinned official 1.97/100 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR282 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.98.md');
  assert.match(notes,/1\.97\/100/);
  assert.match(notes,/Tryb gościa/);
  assert.match(notes,/poprzedniego profilu/);
  assert.match(notes,/Wróć do logowania/);
  assert.match(notes,/potwierdzenia sesji/);
  assert.match(notes,/stare akcje/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-helpers\.test\.js/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ui-removal-stage1\.test\.js/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='45601c1ffafb9dc0b5c791a801280d94d7a5abcfb67dc723408fc1a8b1d585fb';
  assert.ok(pr.includes('280) tag=v1.97; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "280" ]; then\n            # Official baseline asset 988390326, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61227475"\n          fi'));
  assert.match(pr,/280\) OLD_VERSION=1\.97; OLD_CODE=100; NEW_VERSION=1\.98; NEW_CODE=101 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.98\) RELEASE_PR=280 ;;/);
  assert.equal(release.split('1.98) RELEASE_PR=280 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.98" ]; then\n            test "$LATEST_TAG" = "v1.97"\n            test "${{ steps.app_version.outputs.code }}" = "101"\n            # Official baseline asset 988390326, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61227475"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.98" \]; then\s+test "\$OLD_VERSION" = "1\.97"\s+test "\$OLD_CODE" = "100"\s+fi\s+if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "280" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=101" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.98"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 1.99 PR282 runs every E3 gate against the pinned official 1.98/101 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR284 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v1.99.md');
  assert.match(notes,/1\.98\/101/);
  assert.match(notes,/2 tygodnie i miesiąc/);
  assert.match(notes,/żółte oznaczenia KAMAG/);
  assert.match(notes,/I i II zmiany/);
  assert.match(notes,/wybranej osoby/);
  assert.match(notes,/kontynuacje/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='93bef2e4c9942ca9c2248a972e73a07adb5417b20006a4b887f622ceee55f38d';
  assert.ok(pr.includes('282) tag=v1.98; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "282" ]; then\n            # Official baseline asset 988540499, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61229839"\n          fi'));
  assert.match(pr,/282\) OLD_VERSION=1\.98; OLD_CODE=101; NEW_VERSION=1\.99; NEW_CODE=102 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/1\.99\) RELEASE_PR=282 ;;/);
  assert.equal(release.split('1.99) RELEASE_PR=282 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "1.99" ]; then\n            test "$LATEST_TAG" = "v1.98"\n            test "${{ steps.app_version.outputs.code }}" = "102"\n            # Official baseline asset 988540499, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61229839"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "1\.99" \]; then\s+test "\$OLD_VERSION" = "1\.98"\s+test "\$OLD_CODE" = "101"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "282" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=102" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=1\.99"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 2.0 PR284 runs every E3 gate against the pinned official 1.99/102 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR285 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v2.0.md');
  assert.match(notes,/1\.99\/102/);
  assert.match(notes,/jeden kafelek KAMAG/);
  assert.match(notes,/06:00–18:00/);
  assert.match(notes,/18:00–06:00/);
  assert.match(notes,/tygodniowym, dwutygodniowym i miesięcznym/);
  assert.match(notes,/bez powielania/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-layers\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-range-mounted\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-export-presentation\.test\.mjs/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282,284];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='4fddcee19cc55e48a49516917556d966e220339107718440928698083adb2b94';
  assert.ok(pr.includes('284) tag=v1.99; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "284" ]; then\n            # Official baseline asset 988735357, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61235783"\n          fi'));
  assert.match(pr,/284\) OLD_VERSION=1\.99; OLD_CODE=102; NEW_VERSION=2\.0; NEW_CODE=103 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/2\.0\) RELEASE_PR=284 ;;/);
  assert.equal(release.split('2.0) RELEASE_PR=284 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "2.0" ]; then\n            test "$LATEST_TAG" = "v1.99"\n            test "${{ steps.app_version.outputs.code }}" = "103"\n            # Official baseline asset 988735357, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61235783"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "2\.0" \]; then\s+test "\$OLD_VERSION" = "1\.99"\s+test "\$OLD_CODE" = "102"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "284" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=103" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=2\.0"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 2.1 PR285 runs every E3 gate against the pinned official 2.0/103 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR286 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v2.1.md');
  assert.match(notes,/2\.0\/103/);
  assert.match(notes,/Delegowany podgląd grafiku właściciela/);
  assert.match(notes,/jeden kafelek KAMAG/);
  assert.match(notes,/06:00–18:00/);
  assert.match(notes,/18:00–06:00/);
  assert.match(notes,/sam fakt/);
  assert.match(notes,/Podgląd bez eksportu/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282,284,285];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='2bdee4e270fb764e1254264781149f99fd0c6476114f8604ea4a84fdad0715eb';
  assert.ok(pr.includes('285) tag=v2.0; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "285" ]; then\n            # Official baseline asset 988954715, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61232539"\n          fi'));
  assert.match(pr,/285\) OLD_VERSION=2\.0; OLD_CODE=103; NEW_VERSION=2\.1; NEW_CODE=104 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/2\.1\) RELEASE_PR=285 ;;/);
  assert.equal(release.split('2.1) RELEASE_PR=285 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "2.1" ]; then\n            test "$LATEST_TAG" = "v2.0"\n            test "${{ steps.app_version.outputs.code }}" = "104"\n            # Official baseline asset 988954715, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61232539"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "2\.1" \]; then\s+test "\$OLD_VERSION" = "2\.0"\s+test "\$OLD_CODE" = "103"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "285" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=104" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=2\.1"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 2.2 PR286 runs every E3 gate against the pinned official 2.1/104 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR288 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v2.2.md');
  assert.match(notes,/2\.1\/104/);
  assert.match(notes,/jednym trwającym żądaniem/);
  assert.match(notes,/Brak potwierdzenia nie jest już mylony z pustą listą/);
  assert.match(notes,/błędne dane konta/);
  assert.match(notes,/Archiwizacja/);
  assert.match(notes,/delegowany pojedynczy kafelek KAMAG/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/settings-poll-layout\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/employee-removal\.test\.js/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282,284,285,286];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='af37de62569b3b767483d1aad275d1c47f2087c7197d67d7832666c467f7fa14';
  assert.ok(pr.includes('286) tag=v2.1; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "286" ]; then\n            # Official baseline asset 989125942, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61234655"\n          fi'));
  assert.match(pr,/286\) OLD_VERSION=2\.1; OLD_CODE=104; NEW_VERSION=2\.2; NEW_CODE=105 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/2\.2\) RELEASE_PR=286 ;;/);
  assert.equal(release.split('2.2) RELEASE_PR=286 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "2.2" ]; then\n            test "$LATEST_TAG" = "v2.1"\n            test "${{ steps.app_version.outputs.code }}" = "105"\n            # Official baseline asset 989125942, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61234655"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "2\.2" \]; then\s+test "\$OLD_VERSION" = "2\.1"\s+test "\$OLD_CODE" = "104"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "286" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=105" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=2\.2"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 2.3 PR288 runs every E3 gate against the pinned official 2.2/105 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR290 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v2.3.md');
  assert.match(notes,/2\.2\/105/);
  assert.match(notes,/MOJE/);
  assert.match(notes,/tylko w dniu rozpoczęcia/);
  assert.match(notes,/18:00–06:00/);
  assert.match(notes,/06:00–18:00/);
  assert.match(notes,/nie tworzy drugiego oznaczenia/);
  assert.match(notes,/rozliczenia pozostają bez zmian/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/kamag-panels\.test\.mjs/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282,284,285,286,288];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='4ba0a7f35f6fbbcf27012f01101179928c2a3d5781a1234d42282a998c30ece5';
  assert.ok(pr.includes('288) tag=v2.2; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "288" ]; then\n            # Official baseline asset 989314921, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61258219"\n          fi'));
  assert.match(pr,/288\) OLD_VERSION=2\.2; OLD_CODE=105; NEW_VERSION=2\.3; NEW_CODE=106 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/2\.3\) RELEASE_PR=288 ;;/);
  assert.equal(release.split('2.3) RELEASE_PR=288 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "2.3" ]; then\n            test "$LATEST_TAG" = "v2.2"\n            test "${{ steps.app_version.outputs.code }}" = "106"\n            # Official baseline asset 989314921, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61258219"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "2\.3" \]; then\s+test "\$OLD_VERSION" = "2\.2"\s+test "\$OLD_CODE" = "105"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "288" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=106" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=2\.3"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 2.4 PR290 runs every E3 gate against the pinned official 2.3/106 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR292 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v2.4.md');
  assert.match(notes,/2\.3\/106/);
  assert.match(notes,/Google Maps/);
  assert.match(notes,/początek i koniec zapisanej trasy/);
  assert.match(notes,/samodzielnie przelicza/);
  assert.match(notes,/opcjonalna akcja/);
  assert.match(notes,/przybliżony przebieg z punktami GPS/);
  assert.match(notes,/zamkniętej pętli/);
  assert.match(notes,/czas i dystans/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/trip-stops-ui\.test\.js/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282,284,285,286,288,290];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='463e9197443c6edb1006bb7c19b5e56335fcfaf828e1696bfb935d900a5b91a1';
  assert.ok(pr.includes('290) tag=v2.3; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "290" ]; then\n            # Official baseline asset 989732377, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61258243"\n          fi'));
  assert.match(pr,/290\) OLD_VERSION=2\.3; OLD_CODE=106; NEW_VERSION=2\.4; NEW_CODE=107 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/2\.4\) RELEASE_PR=290 ;;/);
  assert.equal(release.split('2.4) RELEASE_PR=290 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "2.4" ]; then\n            test "$LATEST_TAG" = "v2.3"\n            test "${{ steps.app_version.outputs.code }}" = "107"\n            # Official baseline asset 989732377, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61258243"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "2\.4" \]; then\s+test "\$OLD_VERSION" = "2\.3"\s+test "\$OLD_CODE" = "106"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "290" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=107" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=2\.4"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('official APK workflow stays under the GitHub Actions run length limit without weakening the two sequential upgrade gates', async()=>{
  const fs=await import('node:fs/promises');
  const release=await fs.readFile(new URL('../../.github/workflows/build-apk.yml',import.meta.url),'utf8');
  // YAML uses literal block scalars at ten spaces for these shell scripts.
  // Count the decoded lines, not source indentation or YAML step labels.
  const steps=release.split(/^      - name: /m).slice(1);
  const scripts=steps.flatMap(step=>{
    const lines=step.split('\n'),start=lines.findIndex(line=>line==='        run: |');
    if(start<0)return [];
    const body=[];for(const line of lines.slice(start+1)){
      if(line&&!line.startsWith('          '))break;
      body.push(line.slice(10));
    }
    return [{name:lines[0],run:body.join('\n').replace(/\n*$/,'\n')}];
  });
  assert.ok(scripts.length>8);
  for(const {name,run} of scripts)assert.ok(run.length<=21000,name+' exceeds GitHub Actions run limit: '+run.length);
  const baseline=scripts.findIndex(step=>step.name==='Download and verify official upgrade baseline');
  const upgrade=scripts.findIndex(step=>step.name==='Verify in-place upgrade compatibility with latest release');
  assert.ok(baseline>=0&&upgrade===baseline+1,'baseline verification must run immediately before upgrade verification');
  assert.match(scripts[baseline].run,/^set -euo pipefail\n/);
  assert.match(scripts[baseline].run,/gh release download "\$LATEST_TAG"/);
  assert.match(scripts[baseline].run,/cp "\$RUNNER_TEMP\/app-release\.apk" "\$RUNNER_TEMP\/latest-grafik-pracy\.apk"\n$/);
  assert.match(scripts[upgrade].run,/^set -euo pipefail\nOLD_APK="\$RUNNER_TEMP\/latest-grafik-pracy\.apk"\n/);
  assert.match(scripts[baseline].run,/test -s "\$RUNNER_TEMP\/app-release\.apk"/);
  assert.match(scripts[upgrade].run,/test -s "\$OLD_APK"/);
  assert.match(scripts[upgrade].run,/HIGHEST_VERSION=/);
  assert.match(scripts[upgrade].run,/Latest-release upgrade verified/);
  assert.doesNotMatch(steps[baseline],/continue-on-error|\n        if:/);
  assert.doesNotMatch(steps[upgrade],/continue-on-error|\n        if:/);
});

test('GP 2.5 PR292 runs every E3 gate against the pinned official 2.4/107 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR293 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v2.5.md');
  assert.match(notes,/2\.4\/107/);
  assert.match(notes,/potwierdzone postoje magazynowe między przejazdami/);
  assert.match(notes,/Europe\/Warsaw/);
  assert.match(notes,/wyłącznie do odczytu/);
  assert.match(notes,/Nie są doliczane do czasu jazdy/);
  assert.match(notes,/eksportu CSV widocznych przejazdów/);
  assert.match(notes,/neutralny komunikat/);
  assert.match(notes,/Google Maps zachowane/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/history-context\.test\.mjs/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/trip-stops-ui\.test\.js/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282,284,285,286,288,290,292];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='bbbdf5a4f24f29cf3340aec4bf4847bc6fe7a8f27a7d5fbd694b265ab7caff0b';
  assert.ok(pr.includes('292) tag=v2.4; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "292" ]; then\n            # Official baseline asset 989901020, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61259239"\n          fi'));
  assert.match(pr,/292\) OLD_VERSION=2\.4; OLD_CODE=107; NEW_VERSION=2\.5; NEW_CODE=108 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/2\.5\) RELEASE_PR=292 ;;/);
  assert.equal(release.split('2.5) RELEASE_PR=292 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "2.5" ]; then\n            test "$LATEST_TAG" = "v2.4"\n            test "${{ steps.app_version.outputs.code }}" = "108"\n            # Official baseline asset 989901020, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61259239"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "2\.5" \]; then\s+test "\$OLD_VERSION" = "2\.4"\s+test "\$OLD_CODE" = "107"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "292" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=108" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=2\.5"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 2.6 PR293 runs every E3 gate against the pinned official 2.5/108 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR294 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v2.6.md');
  assert.match(notes,/2\.5\/108/);
  assert.match(notes,/jedną propozycję zamiany/);
  assert.match(notes,/nie jest automatycznie ponawiane/);
  assert.match(notes,/Zmiana tygodnia/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-helpers\.test\.js/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282,284,285,286,288,290,292,293];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='aeee7febc582975d216f7d7509715bb3857027167263c661ff0aad4dd0635a65';
  assert.ok(pr.includes('293) tag=v2.5; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "293" ]; then\n            # Official baseline asset 990187594, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61262107"\n          fi'));
  assert.match(pr,/293\) OLD_VERSION=2\.5; OLD_CODE=108; NEW_VERSION=2\.6; NEW_CODE=109 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/2\.6\) RELEASE_PR=293 ;;/);
  assert.equal(release.split('2.6) RELEASE_PR=293 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "2.6" ]; then\n            test "$LATEST_TAG" = "v2.5"\n            test "${{ steps.app_version.outputs.code }}" = "109"\n            # Official baseline asset 990187594, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61262107"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "2\.6" \]; then\s+test "\$OLD_VERSION" = "2\.5"\s+test "\$OLD_CODE" = "108"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "293" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=109" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=2\.6"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 2.7 PR294 runs every E3 gate against the pinned official 2.6/109 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  // Historical mapping retained; current version and package tested by PR295 below.
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v2.7.md');
  assert.match(notes,/2\.6\/109/);
  assert.match(notes,/niedostępność/);
  assert.match(notes,/15 sekundach/);
  assert.match(notes,/nie jest automatycznie ponawiane/);
  assert.match(notes,/odświeżenie tylko odczytu/);
  assert.match(notes,/inna rewizja albo przedział/);
  assert.match(notes,/nie zgłasza fałszywego sukcesu/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/kamag-panels\.test\.mjs/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282,284,285,286,288,290,292,293,294];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='bafa9189ea3d16f54faf3037edd56a8a677a773a192c45177d670d32b6914e06';
  assert.ok(pr.includes('294) tag=v2.6; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "294" ]; then\n            # Official baseline asset 990728371, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61272715"\n          fi'));
  assert.match(pr,/294\) OLD_VERSION=2\.6; OLD_CODE=109; NEW_VERSION=2\.7; NEW_CODE=110 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/2\.7\) RELEASE_PR=294 ;;/);
  assert.equal(release.split('2.7) RELEASE_PR=294 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "2.7" ]; then\n            test "$LATEST_TAG" = "v2.6"\n            test "${{ steps.app_version.outputs.code }}" = "110"\n            # Official baseline asset 990728371, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61272715"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "2\.7" \]; then\s+test "\$OLD_VERSION" = "2\.6"\s+test "\$OLD_CODE" = "109"\s+fi\s+if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "294" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=110" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=2\.7"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});

test('GP 2.8 PR295 runs every E3 gate against the pinned official 2.7/110 and maps exact release approval', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const app = JSON.parse(await read('../app.json')).expo;
  assert.equal(app.version,'2.8');
  assert.equal(app.android.versionCode,111);
  assert.equal(app.android.package,'pl.grafikpracy.app');
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/ownerRead\.test\.mjs/);
  const notes=await read('../RELEASE_NOTES_v2.8.md');
  assert.match(notes,/2\.7\/110/);
  assert.match(notes,/Mój tydzień/);
  assert.match(notes,/niepotwierdzony tydzień/);
  assert.match(notes,/neutralny komunikat/);
  assert.match(notes,/potwierdzony pusty grafik/);
  assert.match(notes,/identycznej treści grafiku/);
  assert.match(notes,/Nie zwiększono częstotliwości ani liczby żądań/);
  assert.match(notes,/Bez zmian backendu, uprawnień, bazy/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/schedule-helpers\.test\.js/);
  const conditions = pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 208/.test(line));
  assert.equal(conditions.length,8);
  const all=[199,201,202,203,208,209,212,217,218,221,222,223,229,232,240,241,242,252,253,254,257,259,261,263,264,265,195,196,267,268,269,270,272,273,271,274,275,277,278,276,279,280,282,284,285,286,288,290,292,293,294,295];
  for (const line of conditions) for (const number of all) assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(conditions[0],/ubuntu-24\.04/);
  const checksum='08cf1352c780526720fbc62ca8b9fcfb9a406c824093d949a74612b0725a8a9b';
  assert.ok(pr.includes('295) tag=v2.7; checksum='+checksum+' ;;'));
  assert.ok(pr.includes('if [ "$PR_NUMBER" = "295" ]; then\n            # Official baseline asset 990996215, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/e3-baseline/app-release.apk")" = "61277075"\n          fi'));
  assert.match(pr,/295\) OLD_VERSION=2\.7; OLD_CODE=110; NEW_VERSION=2\.8; NEW_CODE=111 ;;/);
  assert.match(pr,/diff -u "\$RUNNER_TEMP\/OLD-certs\.txt" "\$RUNNER_TEMP\/NEW-certs\.txt"/);
  assert.match(pr,/test "\$WEB_RESULT" = success\s+test "\$ANDROID_RESULT" = success/);
  assert.match(release,/2\.8\) RELEASE_PR=295 ;;/);
  assert.equal(release.split('2.8) RELEASE_PR=295 ;;').length,2);
  assert.ok(release.includes('if [ "${{ steps.app_version.outputs.value }}" = "2.8" ]; then\n            test "$LATEST_TAG" = "v2.7"\n            test "${{ steps.app_version.outputs.code }}" = "111"\n            # Official baseline asset 990996215, exact verified bytes.\n            test "$(stat -c%s "$RUNNER_TEMP/app-release.apk")" = "61277075"\n            echo "'+checksum+'  $RUNNER_TEMP/app-release.apk" | sha256sum --check\n          fi'));
  assert.match(release,/if \[ "\$CURRENT_VERSION" = "2\.8" \]; then\s+test "\$OLD_VERSION" = "2\.7"\s+test "\$OLD_CODE" = "110"\s+fi\s+HIGHEST_VERSION=.*"\$OLD_VERSION"/);
  assert.match(release,/\.merge_commit_sha == \$sha and \.base\.ref == "main"/);
  assert.match(release,/\.body == \$expected/);
  assert.match(release,/\.created_at > \$merged and \.updated_at == \.created_at/);
  assert.match(pr,/if \[ "\$PR_NUMBER" = "295" \]; then adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionCode=111" && adb shell dumpsys package pl\.grafikpracy\.app \| grep -F "versionName=2\.8"; fi/);
  assert.doesNotMatch(pr,/gh release create|gh release upload/);
  assert.match(release,/gh release create "v\$VERSION"/);
});
