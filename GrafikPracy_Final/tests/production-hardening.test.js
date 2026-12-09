import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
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
  const blockStart = app.indexOf("const scheduleRef=doc(db,'schedules',weekKeyAtSave);");
  const blockEnd = app.indexOf("    },250);", blockStart);
  assert.ok(blockStart >= 0 && blockEnd > blockStart);
  const block = app.slice(blockStart, blockEnd);
  assert.match(block, /const localMap=weekToShiftMap\(localWeek,weekKeyAtSave\)/);
  assert.match(block, /expectedSlots/);
  assert.match(block, /await apiPatchSchedule\(weekKeyAtSave,patchPayload\)/);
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
  assert.match(app, /await apiApproveProposal\(proposal\.id/);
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
  assert.match(app, /remoteWeekConfigByWeekRef\.current\[weekKeyAtSave\]=serverData\.config\?\?null/);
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
  assert.match(source, /localSaveQueueRef\.current = localSaveQueueRef\.current\s*\.then\(\(\) => AsyncStorage\.setItem\(KEY,JSON\.stringify\(data\)\)\)/);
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

test('GPS tracking requires a central device assignment and sends positions through the central API', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(service, /const getDeviceAssignment=async token=>/);
  assert.ok(service.includes("fetch(API_BASE_URL+'/gps/device'"));
assert.ok(service.includes("if(!assignment?.vehicleId)return null;"));
  assert.ok(service.includes("if(!assignment?.vehicleId)return {ok:false,reason:'device-not-assigned'};"));
  assert.match(service, /apiPostGps\(payload,deviceToken\)/);
  assert.match(service, /normalizeVehicleId\(assignment\.vehicleId\)/);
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
  assert.match(panel, /DEZAKTYWUJ/);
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
  assert.match(dashboard, /key="gps-mini-map"/);
  assert.match(dashboard, /window\.updateMiniMapPoint&&window\.updateMiniMapPoint/);
  assert.doesNotMatch(dashboard, /source=\{\{uri:nativeMapUrl\}\}/);
  assert.doesNotMatch(dashboard, /nativeMapUrl/);
});
test('live GPS map keeps its WebView mounted and updates map data without reloading HTML', async () => {
  const fs = await import('node:fs/promises');
  const dashboard = await fs.readFile(new URL('../LiveLocationDashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard, /key="gps-live-map"/);
  assert.match(dashboard, /source=\{\{html:buildLiveMapHtml\(null,\[\],true\)/);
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
  const start = app.indexOf("if(code==='SCHEDULE_FIELD_CONFLICT')");
  const end = app.indexOf("setCloudError('Nie udało się zapisać zmiany grafiku online.", start);
  const block = app.slice(start, end);
  assert.match(block, /await getDoc\(scheduleRef\)/);
  assert.match(block, /remoteShiftMapByWeekRef\.current\[weekKeyAtSave\]=data\.shifts/);
  assert.match(block, /cloudDirtyRef\.current=false/);
  assert.match(block, /Do not auto-retry a conflicting slot/);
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
  assert.match(listener, /\},\[cloudUser,guestMode,cloudRole,ready\]\)/);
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
  assert.match(app, /cloudUpdated\s*&&\s*<View pointerEvents="none" style=\{S\.cloudBannerOverlay\}/);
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
  assert.match(app, /function shiftTime\(times, slot, shift=null\)/);
  assert.match(app, /shift\?\.startTime/);
  assert.match(app, /shift\?\.endTime/);
  assert.match(app, /const openShiftEditor = \(dayIndex,shiftIndex\) =>/);
  assert.match(app, /updateShift\(edit\.dayIndex,edit\.shiftIndex,\{startTime:start,endTime:end\}\)/);
  assert.match(app, /updateShift\(edit\.dayIndex,edit\.shiftIndex,\{warehouse:w\}\)/);
  assert.match(app, /map\[\x60shift_\$\{date\}_\$\{si \+ 1\}\x60\] = \{/);
  assert.match(app, /\.\.\.shift,[\s\S]*?warehouse: shift\.warehouse/);
  assert.match(app, /ZAPISZ GODZINY TEJ ZMIANY/);
  assert.match(app, /Przywróć godziny całego tygodnia/);
});


test('employee account mapping is unique and additional employee keys are supported', async () => {
  const fs = await import('node:fs/promises');
  const schema = await fs.readFile(new URL('../../backend/schema.sql', import.meta.url), 'utf8');
  const backend = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const panel = await fs.readFile(new URL('../AdminUsersPanel.js', import.meta.url), 'utf8');
  assert.match(schema, /CREATE UNIQUE INDEX IF NOT EXISTS users_person_key_unique_idx ON users\(person_key\) WHERE person_key <> '' AND disabled=FALSE/);
  assert.match(backend, /PERSON_ALREADY_ASSIGNED/);
  assert.match(backend, /E_\[a-z0-9\]\{1,32\}/);
  assert.match(panel, /Object\.keys\(people\|\|\{\}\)/);
  assert.doesNotMatch(panel, /const KEYS=\['P','M','L'\]/);
});

// Regression coverage for full historical work-streak continuity across month boundaries.
test('employee summary calendar validates real week dates and groups consecutive workdays', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const calendarStart = app.indexOf('const monthlyCalendar = useMemo(() => {');
  const calendarEnd = app.indexOf('const changeSummaryMonth', calendarStart);
  assert.ok(calendarStart >= 0 && calendarEnd > calendarStart);
  const calendar = app.slice(calendarStart, calendarEnd);
  assert.ok(calendar.includes(String.raw`if(!/^\d{4}-\d{2}-\d{2}$/.test(weekKey)`));
  assert.match(calendar, /if\(!previousWorked\)streak=\(streak\+1\)%colors\.length/);
  assert.match(calendar, /previousWorked=!!info/);
  assert.match(calendar, /const previousMonthDate=new Date\(year,month,0,12\)/);
  assert.match(calendar, /const firstKnownKey=Object\.keys\(dayMap\)\.sort\(\)\[0\]/);
  assert.match(calendar, /for\(let cursor=new Date\(startDate\);cursor<=endDate;cursor\.setDate\(cursor\.getDate\(\)\+1\)\)/);
  assert.match(calendar, /dayMap\[key\]=shifts\.length\?/);
  assert.match(calendar, /filter\(shift=>shift\?\.person===summaryViewPerson\)/);
  assert.match(app, /Kalendarz przepracowanych dni/);
  assert.match(app, /cell\.info\.shifts\.map\(n=>n===1\?'I':'II'\)/);
});


test('admin account service accepts dynamically added employee keys', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../AdminUserService.js', import.meta.url), 'utf8');
  assert.ok(service.includes("/^E_[a-z0-9]{1,32}$/.test(personKey)"));
  assert.match(service, /if\(role==='employee'&&!personKey\)/);
  assert.match(service, /personKey===''\|\|\['P','M','L'\]\.includes\(personKey\)\|\|\/\^E_\[a-z0-9\]\{1,32\}\$\//);
});

test('monthly employee totals use each week configuration and only count shifts in the selected month', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const start = app.indexOf('const selectedMonthlyTotals = useMemo(() => {');
  const end = app.indexOf('const monthlyCalendar = useMemo', start);
  assert.ok(start >= 0 && end > start);
  const totals = app.slice(start, end);
  assert.ok(totals.includes('const fallbackHours=Number(config.hours'));
  assert.ok(totals.includes('shiftDurationHours(shift,fallbackHours)'));
  assert.ok(totals.includes('shiftPayAmount(shift,fallbackHours)'));
  assert.ok(totals.includes('date.getFullYear()!==targetYear||date.getMonth()!==targetMonth'));
});

test('shift pay uses actual overnight/custom duration at 30 PLN per hour and supports a manual amount override', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.ok(app.includes('function shiftDurationHours(shift, fallbackHours=10)'));
  assert.ok(app.includes('function shiftPayAmount(shift, fallbackHours=10)'));
  assert.ok(app.includes('payAmount:Math.round(amount*100)/100'));
  assert.ok(app.includes('ZAPISZ STAWKĘ TEJ ZMIANY'));
  assert.ok(app.includes('Przywróć automatyczne naliczanie'));
  assert.ok(app.includes('shiftPayAmount(shift,currentWeekHours)'));
  assert.ok(app.includes('shiftPayAmount(shift,fallbackHours)'));
});





test('central store hides private recovery and per-shift pay data from non-admin reads', () => {
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.ok(server.includes('function publicStorePayload(name,user,payload={})'));
  assert.ok(server.includes("if(name==='settings')"));
  assert.ok(server.includes('delete safe.recoveryBalances'));
  assert.ok(server.includes('delete safe.recoveryLedger'));
  assert.ok(server.includes("if(name==='schedules')"));
  assert.ok(server.includes('delete clean.payAmount'));
  assert.ok(server.includes("if(!user.person_key||String(shift.person||'')!==String(user.person_key))delete clean.payAmount"));
  assert.ok(server.includes('publicStorePayload(req.params.collection,req.user,x.payload||{})'));
  assert.ok(server.includes('data:publicStorePayload(req.params.collection,req.user,r.rows[0].payload||{})'));
  assert.ok(server.includes("publicStorePayload('schedules',req.user,row.payload||{})"));
});


test('fleet inventory and assignment endpoints are administrator-only', () => {
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.ok(server.includes("app.get('/api/vehicles',auth,admin,async"));
  assert.ok(server.includes("app.get('/api/assignments',auth,admin,async"));
  assert.ok(server.includes("app.post('/api/assignments',auth,admin,async"));
  const panel = fs.readFileSync(new URL('../AdminFleetPanel.js', import.meta.url), 'utf8');
  assert.ok(panel.includes("api('/vehicles')"));
  assert.ok(panel.includes("api('/assignments')"));
});


test('weekly shift-count summary can be shared and excludes employees without shifts', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const start = app.indexOf('const shareWeeklySummary = async () => {');
  const end = app.indexOf('const summaryViewPerson', start);
  assert.ok(start >= 0 && end > start);
  const summary = app.slice(start, end);
  assert.ok(summary.includes('currentWeek.forEach'));
  assert.ok(summary.includes('if(!shift.person)return'));
  assert.ok(summary.includes('if(count>0)lines.push'));
  assert.ok(summary.includes('PODSUMOWANIE TYGODNIA'));
  assert.ok(summary.includes('Share.share'));
  assert.ok(app.includes('onPress={shareWeeklySummary}'));
  assert.ok(app.includes('UDOSTĘPNIJ PODSUMOWANIE TYGODNIA'));
  assert.ok(app.includes("(!CENTRAL_API_ENABLED || cloudRole==='admin')"));
  assert.ok(app.includes("count%100>=12&&count%100<=14?'zmian'"));
});


test('every dialog referenced by the App render tree has a declared component', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const rendered = [...app.matchAll(/\\{([A-Za-z_$][\\w$]*Dialog)\\}/g)].map(match => match[1]);
  const declared = new Set([...app.matchAll(/const\\s+([A-Za-z_$][\\w$]*Dialog)\\s*=/g)].map(match => match[1]));
  assert.ok(rendered.length > 0, 'expected dialog components in the render tree');
  for (const name of rendered) assert.ok(declared.has(name), `rendered dialog ${name} must be declared`);
  assert.doesNotMatch(app, /\\{recoveryLedgerDialog\\}/);
  assert.match(app, /const weekSetupDialog = \\(/);
  assert.match(app, /Ostatnie operacje/);
});
