// Disposable test-only app. Never copy production API/config.
const fs=require('fs'),path=require('path'),cp=require('child_process'),crypto=require('crypto');
const root=path.resolve(__dirname,'../..'),fixture=path.resolve(process.argv[2]||'');
if(!process.argv[2]||!fixture.startsWith(root+path.sep)||fs.existsSync(fixture))throw Error('Use new checkout-local fixture dir');
const files=["ScheduleRangePanel.js","scheduleRange.mjs","scheduleRangeCapture.mjs","scheduleExportPresentation.mjs","kamagViewModel.mjs","kamagCalendar.mjs","scheduleLayers.mjs","ScheduleLayers.js","scheduleDates.js","scheduleHelpers.js","scheduleEngine.js"];
const baseline='456d82074de3629e352e7bb971852a6e240d5f4a',source='731e062e2c61fd8886afeb290ed69e11f632baf4';
const old=cp.execFileSync('git',['show',baseline+':GrafikPracy_Final/AppRuntime.js'],{cwd:root,encoding:'utf8'}),current=fs.readFileSync(path.join(root,'AppRuntime.js'),'utf8');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
function exact(start,end){
 const cut=s=>{const i=s.indexOf(start),j=s.indexOf(end,i+1);if(i<0||j<=i||s.indexOf(start,i+1)>=0)throw Error('Ambiguous source boundary '+start);return s.slice(i,j)};
 const a=cut(old),b=cut(current);if(a!==b)throw Error('Legacy renderer changed: '+start);
 return a;
}
const legacyExport=exact('  const exportJpg =','  const escapeHtml');
const legacyViews=exact('  const listExport =','  const savePin =');
const style=exact('const S = StyleSheet.create({','export default function App()');
fs.mkdirSync(fixture);for(const file of files)fs.copyFileSync(path.join(root,file),path.join(fixture,file));
for(const file of ['App.js','apiClient.js','index.js','app.json','check_android.py'])fs.copyFileSync(path.join(__dirname,file),path.join(fixture,file));
const prefix="import React,{useRef} from 'react';\nimport {View,Text,TouchableOpacity,ScrollView,StyleSheet,Dimensions,Alert} from 'react-native';\nimport {captureRef} from 'react-native-view-shot';\nimport {SlotMarks} from './ScheduleLayers';\nimport {iso,addDays,shortDate,fullDate} from './scheduleDates';\nimport {shiftTime,contrastText} from './scheduleHelpers';\nimport {project,windows,makeLayerSnapshot,layerExportReady} from './scheduleLayers.mjs';\nimport {fixturePeople as PEOPLE,fixtureDays,fixtureKamag,fixtureTimes} from './apiClient';\n";
const setup="export default function LegacyWeekly({format,sharePerson,saveFileToDevice,shareFile}){\nconst exportRef=useRef(null),viewTemplates={list:'simple',table:'classic'},weekStart=new Date(2027,0,4,12),currentWeek=fixtureDays('2027-01-04'),currentWeekTimes=fixtureTimes,currentWeekHours=10,currentWeekWarehouse='OWN DEPOT',warehouse=currentWeekWarehouse,readOnly=true,openShiftEditor=()=>{},personColor=k=>PEOPLE[k]?.color||'#64748b',DAYS=['Poniedziałek','Wtorek','Środa','Czwartek','Piątek','Sobota','Niedziela'];\nconst scope={uid:'fixture-owner',admin:true,personKey:'P',week:'2027-01-04'},rows=[...windows(fixtureKamag,'KAMAG'),...windows(fixtureKamag.filter(r=>r.actualStartsAt).map(r=>({startsAt:r.actualStartsAt,endsAt:r.actualEndsAt})), 'KAMAG · fakt')].map(r=>({...r,ownerKey:'P'}));\nconst exportLayers=makeLayerSnapshot(scope,currentWeek,currentWeekTimes,[{kind:'kamag',enabled:true,ready:true,marks:project(scope.week,currentWeek,currentWeekTimes,rows)},{kind:'availability',enabled:false,ready:false}]),layerExportState=exportLayers,requireConfirmedLayerExport=guard=>guard===exportLayers&&layerExportReady(guard,scope,currentWeek,currentWeekTimes);\n";
const ending="return <View style={{flex:1}}><TouchableOpacity onPress={()=>exportJpg(true)} style={{padding:12,backgroundColor:'#334155'}}><Text style={{color:'#fff'}}>CAPTURE LEGACY</Text></TouchableOpacity><ScrollView removeClippedSubviews={false} contentContainerStyle={{paddingHorizontal:6}}>{format==='table'?compactTable(true,sharePerson):listExport(true,sharePerson)}</ScrollView></View>;\n}\n";
fs.writeFileSync(path.join(fixture,'LegacyWeekly.js'),prefix+setup+legacyExport+legacyViews+ending+style);
fs.writeFileSync(path.join(fixture,'source-provenance.json'),JSON.stringify({baseline,source,legacySections:{exportJpg:sha(legacyExport),views:sha(legacyViews),style:sha(style)},sourceFiles:Object.fromEntries(files.map(f=>[f,sha(fs.readFileSync(path.join(fixture,f)))]))},null,2));
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
fs.writeFileSync(path.join(fixture,'package.json'),JSON.stringify({name:'gp-weekly-fixture',version:'1.0.0',private:true,main:'index.js',dependencies:pkg.dependencies,devDependencies:pkg.devDependencies},null,2));
fs.symlinkSync(path.join(root,'node_modules'),path.join(fixture,'node_modules'),'dir');
console.log('Exact legacy sections unchanged; disposable synthetic fixture prepared');
