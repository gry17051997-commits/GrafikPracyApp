// Test-only, disposable checkout-local Expo app. No production config/API is copied.
const fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'../..'),fixture=path.resolve(process.argv[2]||'');
if(!process.argv[2]||!fixture.startsWith(root+path.sep)||fs.existsSync(fixture))throw Error('Use a new fixture directory within checkout app');
const files=['ScheduleRangePanel.js','scheduleRange.mjs','scheduleRangeCapture.mjs','scheduleExportPresentation.mjs','kamagViewModel.mjs','kamagCalendar.mjs','scheduleLayers.mjs'];
fs.mkdirSync(fixture);for(const file of files)fs.copyFileSync(path.join(root,file),path.join(fixture,file));
for(const file of ['App.js','apiClient.js','index.js','app.json','check.py','check_android.py'])fs.copyFileSync(path.join(__dirname,file),path.join(fixture,file));
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
// Exact already-installed dependencies and their lock; never run repository lifecycle scripts in fixture.
fs.writeFileSync(path.join(fixture,'package.json'),JSON.stringify({name:'gp-range-fixture',version:'1.0.0',private:true,main:'index.js',dependencies:pkg.dependencies,devDependencies:pkg.devDependencies},null,2));
fs.symlinkSync(path.join(root,'node_modules'),path.join(fixture,'node_modules'),'dir');
console.log('Prepared disposable exact-source fixture:',fixture);
