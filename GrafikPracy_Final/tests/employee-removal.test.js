const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../AdminUserService.js'),'utf8').replace(/^import .*$/gm,'').replace(/export async function/g,'async function');
function load(user){
 const requests=[];
 const context={apiMe:async()=>user,api:async(path,options)=>{requests.push([path,options]);return {ok:true};}};
 return {requests,run:vm.runInNewContext(source+'\n({disableUserWithoutFunctions,deleteUserAccountWithoutFunctions})',context)};
}
test('permanent deletion requires typed explicit confirmation and never aliases archiving',async()=>{
 const {run,requests}=load({uid:'admin',role:'admin',disabled:false});
 await assert.rejects(run.deleteUserAccountWithoutFunctions('target'),/potwierdz/i);
 assert.equal(requests.length,0);
 await run.disableUserWithoutFunctions('target');
 await run.deleteUserAccountWithoutFunctions('target','USUŃ');
 assert.equal(requests[0][1].method,'PATCH');
 assert.equal(requests[1][0],'/users/target/permanent-delete');
 assert.equal(requests[1][1].method,'POST');
 assert.equal(requests[1][1].body.confirmation,'target');
});
test('client refuses permanent removal of self and nonadmin',async()=>{
 const a=load({uid:'admin',role:'admin'});
 await assert.rejects(a.run.deleteUserAccountWithoutFunctions('admin','USUŃ'),/własnego/);
 const b=load({uid:'person',role:'employee'});
 await assert.rejects(b.run.deleteUserAccountWithoutFunctions('target','USUŃ'),/administrator/);
 assert.equal(a.requests.length+b.requests.length,0);
});
test('actual administration panel archive and permanent dialog actions and denial', async()=>{
 const babel=require('@babel/core');
 const source=fs.readFileSync(require.resolve('../AdminUsersPanel.js'),'utf8');
 const code=babel.transformSync(source,{babelrc:false,configFile:false,plugins:[require('@babel/plugin-transform-react-jsx'),require('@babel/plugin-transform-modules-commonjs')]}).code;
 let cursor=0;const cells=[],effects=[],calls=[],Fragment=Symbol('Fragment');
 const react={Fragment,useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>cells[i]=typeof v==='function'?v(cells[i]):v]},useRef(value){const i=cursor++;return cells[i]??={current:value}},useEffect(fn){if(!cells[cursor++]){effects.push(fn);cells[cursor-1]=true;}},createElement(type,props,...children){return {type,props:props||{},children}}};
 const native={useWindowDimensions:()=>({width:360,fontScale:1}),Platform:{OS:'android'},AppState:{currentState:'active',addEventListener:()=>({remove(){}})},Alert:{alert(){}},...Object.fromEntries(['Modal','ScrollView','Text','TextInput','TouchableOpacity','View'].map(x=>[x,x]))};
 let holdRoster=null,poll=null,rosterCalls=0;const rosterSlotRef={current:null};
 let users=[{uid:'admin',role:'admin',displayName:'Admin',disabled:false},{uid:'legacy',role:'employee',displayName:'Pracownik',disabled:false}];
 const modules={react,'react-native':native,'./OwnerRead':{useOwnerGrants:()=>()=>null},'./AdminFleetPanel':'Fleet','./apiClient':{api:async()=>{rosterCalls++;return holdRoster?holdRoster:{users:users.slice()};}},'./AdminUserService':{
  disableUserWithoutFunctions:async id=>{calls.push(['archive',id]);users=users.map(u=>u.uid===id?{...u,disabled:true}:u);},
  deleteUserAccountWithoutFunctions:async(id,confirmation)=>{calls.push(['delete',id,confirmation]);const e=new Error('USER_DELETE_BLOCKED');e.code='USER_DELETE_BLOCKED';e.details={categories:['HISTORY_NOT_PROVEN_ABSENT']};throw e;}
 }};
 const out={};const oldSet=global.setInterval,oldClear=global.clearInterval;global.setInterval=fn=>{poll=fn;return 1;};global.clearInterval=()=>{};
 try{
  new Function('exports','require',code)(out,id=>modules[id]);
  const render=()=>{cursor=0;const tree=out.default({cloudUser:{uid:'admin',role:'admin'},rosterEnabled:true,rosterCurrent:()=>true,rosterScopeKey:'fixture',rosterSlotRef});effects.splice(0).forEach(fn=>fn());return tree;};
  const list=x=>Array.isArray(x)?x.flatMap(list):x&&typeof x==='object'?(x.type==='Modal'&&!x.props.visible?[]:[x,...list(x.children)]):[];
  const label=x=>Array.isArray(x)?x.map(label).join(''):x&&typeof x==='object'?label(x.children):x==null||typeof x==='boolean'?'':String(x);
  const control=(tree,name)=>list(tree).find(x=>x.type==='TouchableOpacity'&&label(x)===name);
  const visibleModal=tree=>list(tree).find(x=>x.type==='Modal'&&x.props.visible);
  let tree=render();await new Promise(r=>setImmediate(r));tree=render();
  const staleRows=users.map(row=>({...row}));let resolveStale;holdRoster=new Promise(r=>resolveStale=r);
  const beforeRoster=rosterCalls;const oldRead=poll();assert.equal(rosterCalls,beforeRoster+1);
  control(tree,'ARCHIWIZUJ').props.onPress();tree=render();
  assert.match(label(visibleModal(tree)),/Grafiki, rozliczenia, trasy i powiązania pozostaną/);
  await control(visibleModal(tree),'ARCHIWIZUJ').props.onPress();tree=render();
  assert.equal(calls.length,1);assert.equal(calls[0][0],'archive');
  assert.equal(control(tree,'ARCHIWIZUJ'),undefined);
  const skipped=poll();assert.equal(rosterCalls,beforeRoster+1,'archive retirement must not overlap physical request');await skipped;assert.ok(rosterSlotRef.current,'archive retirement must not release physical request');
  resolveStale({users:staleRows});await oldRead;tree=render();
  assert.equal(rosterSlotRef.current,null);assert.equal(control(tree,'ARCHIWIZUJ'),undefined,'retired stale roster must not resurrect archived row');
  holdRoster=null;await poll();tree=render();assert.equal(control(tree,'ARCHIWIZUJ'),undefined);
  control(tree,'Pokaż archiwum').props.onPress();tree=render();
  assert.ok(control(tree,'PRZYWRÓĆ'));
  control(tree,'USUŃ TRWALE').props.onPress();tree=render();
  let modal=visibleModal(tree);
  assert.equal(control(modal,'USUŃ TRWALE').props.disabled,true);
  list(modal).find(x=>x.type==='TextInput').props.onChangeText('USUŃ');tree=render();
  modal=visibleModal(tree);assert.equal(control(modal,'USUŃ TRWALE').props.disabled,false);
  await control(modal,'USUŃ TRWALE').props.onPress();tree=render();
  assert.deepEqual(calls[1],['delete','legacy','USUŃ']);
  assert.match(label(visibleModal(tree)),/Trwałe usunięcie zablokowane: nie można potwierdzić braku historii konta/);
  assert.match(label(tree),/Pracownik/);
 }finally{global.setInterval=oldSet;global.clearInterval=oldClear;}
});
