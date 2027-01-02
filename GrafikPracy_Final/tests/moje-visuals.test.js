import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';

const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');

test('existing authorized MOJE scope is the only backdrop mount; original root survives all tab transitions',()=>{
  const scope=app.match(/const canViewMine=([^;]+);/);
  assert.ok(scope);
  assert.equal(scope[1],'canViewKamag||canViewAvailability');
  const personalAccess=app.match(/const personalAccess\s*=\s*([^;]+);/);
  assert.ok(personalAccess&&personalAccess[1].includes('!guestMode'));
  assert.match(app,/const canViewKamag = personalAccess && cloudUser\.role==='admin' && cloudRole==='admin';/);
  assert.match(app,/const canViewAvailability = personalAccess && cloudUser\.role==='employee' && cloudRole==='employee' && !!cloudUser\.personKey;/);
  assert.equal((app.match(/<ImageBackground source=\{require\('\.\/icon-512\.png'\)\} resizeMode="cover" style=\{S\.background\}>/g)||[]).length,2,'login and authenticated legacy backgrounds remain');
  const mount=app.match(/<View style=\{S\.scrim\}>\s*\{([^{}]+?)&&<MojeBackdrop\/>\}\s*<SafeAreaView edges=/);
  assert.ok(mount,'decorative backdrop must mount behind authenticated content with a synchronous guard');
  const mounted=new Function('tab','canViewMine','return Boolean('+mount[1]+')');
  for(const tab of ['grafik','teraz','auto','summary','ustawienia','moje'])for(const allowed of [true,false]){
    assert.equal(mounted(tab,allowed),tab==='moje'&&allowed,tab+' '+allowed);
  }
  assert.equal((app.match(/<MojeBackdrop\/>/g)||[]).length,1);
  assert.match(app,/useEffect\(\(\)=>\{if\(!canViewMine&&tab==='moje'\)setTab\('grafik'\);\},\[canViewMine,tab\]\)/);
  assert.match(app,/tab==='moje' && canViewKamag \? <KamagPanel/);
  assert.match(app,/tab==='moje' && canViewAvailability \? <AvailabilityPanel/);
});

test('both navs use the exact same image component only for the existing MOJE entry',()=>{
  assert.equal((app.match(/canViewMine \? \[\['moje',null,'MOJE'\]\] : \[\]/g)||[]).length,2);
  assert.match(app,/\{key==='moje'\?<MojeTruckIcon\/>:<Text style=\{S\.webNavIcon\}>\{icon\}<\/Text>\}/);
  assert.match(app,/\{key==='moje'\?<MojeTruckIcon\/>:<Text style=\{S\.navIcon\}>\{icon\}<\/Text>\}/);
  assert.equal((app.match(/<MojeTruckIcon\/>/g)||[]).length,2);
  assert.equal((app.match(/accessibilityLabel=\{label\} accessibilityState=\{\{selected:tab===key\}\}/g)||[]).length,2);
  assert.doesNotMatch(app,/\['moje','💼','MOJE'\]/);
});

const visualPath=new URL('../MojeVisuals.js',import.meta.url);
function renderVisuals(){
  // Exercise the real, hook-free React component bodies with a capture renderer
  // rather than requiring Android native modules on a Node CI worker.
  const source=fs.readFileSync(visualPath,'utf8').replace(/^import .*;\s*$/gm,'').replace(/export function /g,'function ');
  const asset={fixture:'original PNG'};
  const createElement=(type,props,...children)=>({type,props:props||{},children});
  const context={
    React:{createElement},View:'View',Image:'Image',
    StyleSheet:{absoluteFillObject:{position:'absolute',top:0,right:0,bottom:0,left:0},create:value=>value},
    require:path=>{assert.equal(path,'./assets/moje-truck.png');return asset;},
  };
  const rendered=vm.runInNewContext(source+'\n;({icon:MojeTruckIcon(),backdrop:MojeBackdrop()})',context);
  return {...rendered,asset};
}

test('actual visual components render the original contained image and noninteractive opaque backdrop',()=>{
  const {icon,backdrop,asset}=renderVisuals();
  assert.equal(icon.type,'Image');
  assert.equal(icon.props.source,asset);
  assert.equal(icon.props.resizeMode,'contain');
  assert.equal(icon.props.fadeDuration,0);
  assert.equal(icon.props.accessible,false);
  assert.equal(icon.props['aria-hidden'],true);
  assert.equal(icon.props.style.height,25);
  assert.equal(icon.props.style.maxWidth,'100%');
  assert.ok(icon.props.style.width>=30&&icon.props.style.width<=40);
  assert.equal(backdrop.type,'View');
  assert.equal(backdrop.props.pointerEvents,'none');
  assert.equal(backdrop.props.accessible,false);
  assert.equal(backdrop.props.accessibilityElementsHidden,true);
  assert.equal(backdrop.props.importantForAccessibility,'no-hide-descendants');
  assert.equal(backdrop.props['aria-hidden'],true);
  assert.equal(backdrop.props.style.position,'absolute');
  for(const side of ['top','right','bottom','left'])assert.equal(backdrop.props.style[side],0);
  assert.equal(backdrop.props.style.backgroundColor,'#090f17');
  const mark=backdrop.children.find(child=>child.type==='Image');
  assert.ok(mark);
  assert.equal(mark.props.source,asset);
  assert.equal(mark.props.resizeMode,'contain');
  assert.equal(mark.props.fadeDuration,0);
  assert.ok(mark.props.style.opacity>0&&mark.props.style.opacity<=0.14);
  assert.ok(backdrop.children.some(child=>child.type==='View'&&child.props.style.backgroundColor==='#d69a37'));
  assert.doesNotMatch(fs.readFileSync(visualPath,'utf8'),/\b(?:useState|useEffect|AsyncStorage|fetch|setTimeout|Animated)\b/);
});

test('asset is the unmodified user-provided 1774×887 RGBA PNG',()=>{
  const data=fs.readFileSync(new URL('../assets/moje-truck.png',import.meta.url));
  assert.equal(data.length,1478125);
  assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(data.readUInt32BE(16),1774);
  assert.equal(data.readUInt32BE(20),887);
  assert.equal(data[24],8);
  assert.equal(data[25],6);
  assert.equal(createHash('sha256').update(data).digest('hex'),'94b99d8d090d8ef39a075faad8eca373acf96059f5f05943e16b4f18e40a21dd');
});

test('deployed WWW CSS bounds the viewport, keeps only app scroll regions and leaves horizontal gestures available',()=>{
  const css=fs.readFileSync(new URL('../web-mobile.css',import.meta.url),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
  const block=(selector)=>{
    const escaped=selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const re=new RegExp('(?:^|})\\s*'+escaped+'\\s*\\{([^}]*)\\}','m');
    const found=css.match(re);
    assert.ok(found,'missing viewport rule '+selector);
    return found[1].replace(/\s+/g,'');
  };
  const shared=block('html, body, #root');
  assert.match(shared,/width:100%;/);
  assert.match(shared,/min-width:0;/);
  assert.match(shared,/min-height:0;/);
  assert.match(shared,/overflow:hidden;/);
  const dynamic=block('body, #root');
  assert.match(dynamic,/height:100vh;height:100dvh;/,'usable viewport with fallback rather than mismatched min-height');
  const root=block('#root');
  assert.match(root,/display:flex;flex-direction:column;/);
  assert.match(root,/padding-bottom:env\(safe-area-inset-bottom,0px\);/);
  const shell=block('#root > div');
  for(const property of ['width:100%!important','max-width:100%!important','min-width:0!important','height:100%!important','min-height:0!important','flex:110%!important','overflow:hidden!important'])assert.ok(shell.includes(property),property);
  assert.match(css,/@media\s*\(min-width:701px\)\s*\{\s*#root > div\s*\{\s*max-width:960px !important;\s*margin:0 auto;/);
  assert.doesNotMatch(css,/width:\s*100vw|overflow-y:\s*auto|scrollbar-gutter:\s*stable|touch-action:\s*pan-y|position:\s*(fixed|sticky)/);
  assert.match(css,/touch-action:\s*auto/);
  assert.match(app,/webNav:\{flexShrink:0,width:'100%'/,'normal flex footer, no overlay hack');
  assert.match(app,/\{Platform\.OS==='web' && <View style=\{S\.webNav\}>/);
  assert.match(app,/\{Platform\.OS!=='web' && <View style=\{\[S\.nav,/);
});
