// Optional Android compatibility check. Only the disposable project gets native widgets.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-widgets-'));
const names = ['GrafikTeraz','GrafikAuto','GrafikRaport'];
const options = {cwd:temp, stdio:'inherit', env:{...process.env, CI:'1', EXPO_NO_TELEMETRY:'1'}};
const npm = (...args) => execFileSync('npm', [...args,'--ignore-scripts','--no-fund','--no-audit'], options);
const expo = (...args) => execFileSync(process.execPath, ['node_modules/expo/bin/cli', ...args], options);

try {
  for (const name of fs.readdirSync(root)) {
    if (name.endsWith('.js') || ['hooks','icon-512.png','package.json','package-lock.json'].includes(name)) {
      fs.cpSync(path.join(root,name),path.join(temp,name),{recursive:true});
    }
  }
  npm('ci');
  npm('install','--save-exact','react-native-android-widget@0.17.3');

  const config = JSON.parse(fs.readFileSync(path.join(root,'app.json'),'utf8'));
  const widgets = names.map(name => ({
    name, minWidth:'250dp', minHeight:'160dp', resizeMode:'horizontal|vertical', updatePeriodMillis:1800000
  }));
  config.expo.plugins.push(['react-native-android-widget',{widgets}]);
  fs.writeFileSync(path.join(temp,'app.json'),JSON.stringify(config));
  fs.appendFileSync(path.join(temp,'index.js'),`
if (Platform.OS === 'android') {
  const {registerWidgetTaskHandler} = require('react-native-android-widget');
  const {widgetTaskHandler} = require('./widget-task-handler');
  registerWidgetTaskHandler(widgetTaskHandler);
}
`);
  expo('prebuild','--platform','android','--no-install');
  const main = path.join(temp,'android/app/src/main');
  const manifest = fs.readFileSync(path.join(main,'AndroidManifest.xml'),'utf8');
  const receivers = manifest.match(/<receiver\b[^>]*>[\s\S]*?<\/receiver>/g) || [];
  const pkg = config.expo.android.package.replaceAll('.','/');
  for (const name of names) {
    const matches = receivers.filter(xml => xml.includes('android:name=".widget.'+name+'"'));
    assert.equal(matches.length,1,name);
    assert.ok(matches[0].includes('android:exported="false"'));
    assert.ok(matches[0].includes('android.appwidget.action.APPWIDGET_UPDATE'));
    const provider = 'widgetprovider_'+name.toLowerCase();
    assert.ok(matches[0].includes('@xml/'+provider+'"'));
    assert.ok(fs.existsSync(path.join(main,'res/xml',provider+'.xml')));
    assert.ok(fs.existsSync(path.join(main,'java',pkg,'widget',name+'.java')));
  }
  expo('export','--platform','android','--max-workers','2');
  console.log('OK: 3 Android providers and Metro export. No Gradle build or device test.');
} finally {
  fs.rmSync(temp,{recursive:true,force:true});
}
