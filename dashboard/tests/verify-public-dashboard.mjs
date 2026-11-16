// Exercises the actual dashboard module with a small DOM stand-in and loopback APIs.
// This is not layout, screenshot or browser verification.
import fs from 'node:fs';
import worker from '../src/worker.js';
import { createEnvironment } from './public-env.mjs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { QualityPanel } from '../public/quality-view.js';
import * as model from '../public/device-model.js';
import * as deviceView from '../public/device-view.js';
import {singleFlight} from '../public/refresh-loop.js';
const checks=[];
function test(name,run){run();checks.push({name,passed:true});}
const decode=s=>s.replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"');
const dataKey=k=>k.slice(5).replace(/-([a-z])/g,(_,x)=>x.toUpperCase());
class Element {
 constructor(tag='div'){this.tagName=tag;this.nodes=[];this.attributes={};this.dataset={};this.events={};this.className='';this.hidden=false;this._value=null;this.classList={toggle:(c,force)=>{const set=new Set(this.className.split(/\s+/).filter(Boolean)),on=force??!set.has(c);if(on)set.add(c);else set.delete(c);this.className=[...set].join(' ');return on;},contains:c=>this.className.split(/\s+/).includes(c)};}
 set id(v){this.attributes.id=String(v);} get id(){return this.attributes.id;}
 get children(){return this.nodes.filter(n=>typeof n==='object');}
 append(...items){for(const item of items){if(typeof item==='object')item.parent=this;this.nodes.push(item);}}
 replaceChildren(...items){this.nodes=[];if(this.tagName==='select')this._value=null;this.append(...items);}
 set textContent(v){this.replaceChildren(String(v));} get textContent(){return this.nodes.map(n=>typeof n==='object'?n.textContent:n).join('');}
 set innerHTML(v){this.replaceChildren(...parse(v).nodes);} get innerHTML(){return this.nodes.map(n=>typeof n==='object'?`<${n.tagName} ${Object.entries({...n.attributes,...(n.className?{class:n.className}:{})}).map(([k,v])=>`${k}="${v}"`).join(' ')}>${n.innerHTML}</${n.tagName}>`:n).join('');}
 setAttribute(k,v){this.attributes[k]=String(v);if(k==='class')this.className=String(v);if(k==='hidden')this.hidden=true;if(k.startsWith('data-'))this.dataset[dataKey(k)]=String(v);}
 getAttribute(k){return k==='class'?this.className:k.startsWith('data-')?this.dataset[dataKey(k)]:this.attributes[k];}
 removeAttribute(k){delete this.attributes[k];if(k==='hidden')this.hidden=false;}
 get value(){if(this.tagName==='select'){return this.selectedOptions[0]?.value??'';}return this._value??this.attributes.value??(this.tagName==='option'?this.textContent:'');}
 set value(v){this._value=String(v);}
 get options(){return this.children.filter(x=>x.tagName==='option');}
 get selectedIndex(){return this._value!==null?this.options.findIndex(o=>o.value===this._value):Math.max(0,this.options.findIndex(o=>o.attributes.selected!==undefined));}
 get selectedOptions(){return this.options[this.selectedIndex]?[this.options[this.selectedIndex]]:[];}
 add(item){this.append(item);}
 addEventListener(t,fn){(this.events[t]??=[]).push(fn);}
 closest(s){return matches(this,s)?this:this.parent?.closest(s)??null;}
 querySelectorAll(s){return this.children.flatMap(c=>[...(matches(c,s)?[c]:[]),...c.querySelectorAll(s)]);}
 querySelector(s){return this.querySelectorAll(s)[0]??null;}
 contains(el){return this===el||this.children.some(c=>c.contains(el));}
 focus(){document.activeElement=this;} scrollIntoView(){}
 click(){for(const fn of this.events.click||[])fn({target:this,preventDefault(){}});}
}
function matches(el,s){if(s.startsWith('#'))return el.attributes.id===s.slice(1);if(s.startsWith('.'))return el.classList.contains(s.slice(1));const m=/^\[([^=\]]+)(?:=["']?([^"'\]]+)["']?)?\]$/.exec(s);if(m)return m[2]===undefined?el.getAttribute(m[1])!==undefined:el.getAttribute(m[1])===m[2];return el.tagName===s;}
function parse(html){const root=new Element('root'),stack=[root];for(const token of html.match(/<!--[\s\S]*?-->|<[^>]*>|[^<]+/g)||[]){if(token.startsWith('<!--')||token.startsWith('<!'))continue;if(token.startsWith('</')){stack.pop();continue;}if(token.startsWith('<')){const m=/^<([\w-]+)/.exec(token);if(!m)continue;const node=new Element(m[1]);for(const a of token.slice(m[0].length).matchAll(/([\w-]+)(?:="([^"]*)"|='([^']*)')?/g))node.setAttribute(a[1],decode(a[2]??a[3]??''));stack.at(-1).append(node);if(!['input','meta','link','br','hr','img'].includes(node.tagName)&&!token.endsWith('/>'))stack.push(node);}else stack.at(-1).append(decode(token));}return root;}
const {db,env}=createEnvironment();
db.prepare("UPDATE node_state SET area_code='Yogyakarta' WHERE origin_node_id='AURORA-PJUTS-01'").run();
const html=await(await worker.fetch(new Request('https://memory.invalid/'),env)).text(),body=html.split('<body>')[1].split('<script type="module">')[0];
const document=parse(body);document.createElement=tag=>new Element(tag);document.createElementNS=(_ns,tag)=>new Element(tag);document.getElementById=id=>document.querySelector('#'+id);document.addEventListener=()=>{};document.hidden=false;document.activeElement=null;globalThis.document=document;
const requests=[],pending=new Set();let failFixture=false,failLatest=false,failCatalog=false;
const fetcher=(input,options)=>{const url=new URL(input,'http://127.0.0.1:8870');requests.push(url.pathname+url.search);const p=(failLatest&&url.pathname==='/api/latest')||(failCatalog&&url.pathname==='/api/nodes')?Promise.resolve(new Response('',{status:503})):failFixture&&url.pathname==='/__local/iffat-packet'?Promise.resolve(new Response('',{status:503})):worker.fetch(new Request(url,options),env);pending.add(p);p.then(()=>pending.delete(p),()=>pending.delete(p));return p;};
const location={href:'http://127.0.0.1:8870/',get origin(){return new URL(this.href).origin;},get pathname(){return new URL(this.href).pathname;},get search(){return new URL(this.href).search;},assign(v){this.href=new URL(v,this.href).href;}};
const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import[^;\n]+;\s*$/gm,'');
const context={singleFlight,RefreshLoop:class{start(){}wake(){}},Option:class extends Element{constructor(text,value){super("option");this.textContent=text;this.value=value;}},...model,...deviceView,document,URL,URLSearchParams,Intl,Date,JSON,Map,Set,Object,Number,String,AbortController,setTimeout,clearTimeout,setInterval(){},fetch:fetcher,location,history:{pushState(_a,_b,url){location.href=new URL(url,location.href).href;}},window:{scrollTo(){},addEventListener(){}},QualityPanel:class extends QualityPanel{constructor(root,reader){super(root,reader??fetcher);}}};
const ctx=vm.createContext(context);
new vm.Script(source+'\nglobalThis.api={selectNode,showOverview,showSub,openMessage,restoreRoute,changeRange,loadDetail,loadLatest,refreshReports,loadCatalog,renderDetail,apiPath};').runInContext(ctx);
async function settle(){for(let i=0;i<60;i++){await new Promise(r=>setTimeout(r,10));if(!pending.size&&i>3)return;}throw Error('Local requests did not settle');}
const $=id=>document.getElementById(id);
let completed=false;
try{
 await settle();
 test('Catalog is physical-only and no fixture/person-based entries exist',()=>{assert.match($('catalog').textContent,/AURORA-PJUTS-01/);assert.doesNotMatch($('catalog').textContent,/68 %|812|506/);assert.equal($('fixtureEntry'),null);assert.doesNotMatch(html,/Arsip uji|Pengembangan lokal|Contoh kasus|Pratinjau lokal/);});
 test('Only a positive latest-anomaly count activates the alarm card; clearing it removes the state',()=>{
  const saved=vm.runInContext('catalog.summary.latest_anomaly_nodes',ctx);
  vm.runInContext('catalog.summary.latest_anomaly_nodes=1;renderStats()',ctx);
  assert.equal($('stats').children[0].classList.contains('stat-alert'),true);
  assert.equal($('stats').querySelectorAll('.stat-alert').length,1);
  assert.match($('stats').children[0].textContent,/Anomali terakhir1/);
  vm.runInContext('catalog.summary.latest_anomaly_nodes=0;renderStats()',ctx);
  assert.equal($('stats').querySelectorAll('.stat-alert').length,0);
  ctx.savedAlarmCount=saved;vm.runInContext('catalog.summary.latest_anomaly_nodes=savedAlarmCount;renderStats()',ctx);
 });
 test('Subsystems precede quality and charts, while mobile cards share the existing catalog',()=>{
  assert(html.indexOf('id="profileReadings"')<html.indexOf('id="qualityContent"'));
  assert(html.indexOf('id="qualityContent"')<html.indexOf('id="conditionView"'));
  assert.equal($('catalogCards').children.length,$('catalog').children.length);
  assert.match($('catalogCards').textContent,/Yogyakarta/);
  assert.equal($('catalogCards').querySelector('a').textContent,'Buka detail');
 });
 ctx.api.selectNode('AURORA-PJUTS-01',true,'condition',false);await settle();
 test('Default node detail reserves device fields as dashes without loading examples',()=>{assert.match($('selectedNode').textContent,/Belum ada telemetri perangkat/);assert.match($('profileReadings').textContent,/Tegangan—/);assert.equal($('readingSource'),null);assert.match($('selectedNode').textContent,/Suhu lampu—/);assert.doesNotMatch($('selectedNode').textContent,/LM75|Suhu sensor 5/);assert.doesNotMatch(document.textContent,/12,18|4,55|6.678|BATTERY_LOW|Sumber pembacaan|Contoh telemetri|Unduh pembacaan/);assert(requests.every(url=>!url.includes('iffat-packet')));});
 test('Physical history/graph/quality cannot borrow the 132 archived readings',()=>{assert.equal($('chart').hidden,true);assert.equal($('historyNewer').disabled,true);assert.equal($('historyOlder').disabled,true);assert.match($('qualityContent').textContent,/Belum ada pengukuran/);assert($('exportCsv').href.includes('/api/export?'));assert.equal($('communication').closest('details').hidden,true);});
 const previousTrend=vm.runInContext('trend',ctx);ctx.savedTrend=previousTrend;
 new vm.Script('trend={total_messages:1,buckets:[{sample_count:0,avg_value:null}]};drawTrendChart("chart","chartEmpty","chartNote");').runInContext(ctx);
 test('All-NA metric stays explicitly unavailable rather than drawing a zero curve',()=>{assert.equal($('chart').hidden,true);assert.match($('chartEmpty').textContent,/Nilai metrik belum tersedia/);});
 new vm.Script('trend=savedTrend;chartRenderKey=null;renderChart();').runInContext(ctx);
 // Populate only the disposable memory DB to exercise history/chart/pagination, not public cloud.
 for(let i=0;i<102;i++)db.prepare('INSERT INTO telemetry(origin_node_id,message_id,ts,received_at_ms,source_type,values_json,link_json)VALUES(?,?,?,?,?,?,?)').run('AURORA-PJUTS-01','memory-history-'+i,Date.now()-3600000+i*30000,Date.now()-3599000+i*30000,'physical',JSON.stringify({telemetry_profile:model.DEVICE_PROFILE,lux_ambient:500+i,battery_voltage:12.18,sensor_temperature_2:'NA'}),'{}');
 ctx.api.selectNode('AURORA-PJUTS-01',true,'history');await settle();
 test('Physical history retains SVG chart, pagination, CSV and message detail',()=>{assert.equal($('history').children.length,100);assert.equal($('historyChart').hidden,false);assert($('historyChart').children.length>0);assert.equal($('historyOlder').disabled,false);assert($('exportCsv').href.startsWith('/api/export?'));assert.equal($('exportCsv').textContent,'Unduh riwayat CSV');assert.doesNotMatch($('selectedNode').textContent,/Arsip|contoh|Iffat/i);});
 await ctx.api.openMessage('memory-history-101');await settle();
 test('Selected message detail is accessible and API failure preserves stale readings',()=>{assert.equal($('selectedMessage').hidden,false);assert.match($('messageContent').textContent,/memory-history-101/);});
 const last=vm.runInContext('detail',ctx);ctx.savedDetail=last;
 new vm.Script('latestError="HTTP 503";renderDetail();').runInContext(ctx);
 test('API failure is explicit and does not replace readings with false zeros or mark offline',()=>{assert.equal($('status').hidden,false);assert.match($('selectedNode').textContent,/Data belum diperbarui/);assert.match($('profileReadings').textContent,/12,18/);assert.doesNotMatch($('selectedNode').textContent,/offline/i);});
 ctx.api.showOverview();await settle();
 test('Back to device catalog preserves known node metadata and filters',()=>{assert.equal($('overview').hidden,false);assert.match($('catalog').textContent,/AURORA-PJUTS-01/);assert($('areaFilter').options.length>0);assert(requests.some(url=>url.startsWith('/api/nodes?')));});
 // Enrich the same physical-node host fixture; this disposable DB is never uploaded.
 env.DEMO_INGEST_TOKEN='memory-demo-token';
 const fixtureValues=JSON.parse(fs.readFileSync('tests/support/generated-samples.jsonl','utf8').split('\n')[1]);
 const rejected=await worker.fetch(new Request('https://memory.invalid/api/telemetry',{method:'POST',headers:{Authorization:'Bearer '+env.DEMO_INGEST_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({schema_version:'0.1',origin_node_id:'AURORA-DEMO-ESP32',message_id:'blocked-demo',ts:Date.now(),source_type:'simulated',values:fixtureValues})}),env);
 assert.equal(rejected.status,401);
 db.exec("DELETE FROM telemetry;DELETE FROM node_state;INSERT INTO node_state(origin_node_id)VALUES('AURORA-PJUTS-01');");
 for(let i=0;i<4;i++){
  const p={schema_version:'0.1',origin_node_id:'AURORA-PJUTS-01',message_id:'memory-ui-'+i,ts:Date.now()-120000+i*30000,source_type:'physical',values:{...fixtureValues,lux_ambient:640+i*40}};
  const r=await worker.fetch(new Request('https://memory.invalid/api/telemetry',{method:'POST',headers:{Authorization:'Bearer '+env.INGEST_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(p)}),env);
  assert.equal(r.status,201);
 }
 await vm.runInContext('loadCatalog()',ctx);await settle();
 test('Only PJUTS-01 appears and the removed demo cannot return',()=>{assert.match($('catalog').textContent,/AURORA-PJUTS-01/);assert.doesNotMatch($('catalog').textContent,/AURORA-DEMO|AURORA-PJUTS-02|Simulasi ESP32/);});
 ctx.api.selectNode('AURORA-PJUTS-01',true,'history');await settle();
 test('Physical node retains all grouped channels, NA, signed values, graph and history',()=>{assert.match($('profileReadings').textContent,/12,42/);assert.match($('profileReadings').textContent,/-0,12/);assert.equal(model.deviceReading(vm.runInContext('detail.node.measurement',ctx),'sensor_temperature_2').state,'unavailable');assert.equal($('history').children.length,4);assert.match($('history').textContent,/Perangkat/);assert.equal($('historyChart').hidden,false);assert.equal($('communication').closest('details').hidden,true);assert($('exportCsv').href.includes('AURORA-PJUTS-01'));assert.doesNotMatch($('selectedNode').textContent,/Format telemetri belum didukung/);});
 await ctx.api.openMessage('memory-ui-3');await settle();
 test('Message detail and quality retain physical provenance and measurement timing',()=>{assert.match($('messageContent').textContent,/Perangkat/);assert.match($('messageContent').textContent,/memory-ui-3/);assert.doesNotMatch($('qualityContent').textContent,/Belum ada pengukuran/);});
 test('Main device view has no diagnostics or retired temperature cards; raw fields stay in message detail',()=>{
  assert.equal($('profileReadings').querySelector('.diagnostic-panel'),null);
  assert.doesNotMatch($('profileReadings').textContent,/Diagnostik|Format paket|Urutan paket|Suhu sensor [1245]|I_bat_sq/);
  assert.match($('selectedNode').textContent,/Suhu lampu/);
  assert.match($('profileReadings').textContent,/Suhu lingkungan/);
  assert.match($('messageContent').textContent,/sensor_temperature_2/);
 });
 test('Clean overview removes duplicate subtitles while region filtering remains available',()=>{
  assert.equal($('areaStrip').hidden,true);assert.equal($('catalogPage').closest('.pager').hidden,true);
  assert.equal($('priorityList').querySelector('.meta'),null);assert.equal($('priorityList').querySelector('.reading'),null);
  assert($('areaFilter').options.length>1);
 });
 test('Message metadata has five distinct bold labels and preserves the full ID',()=>{
  const metadata=$('messageContent').querySelector('.message-metadata');
  assert.equal(metadata.children.length,5);assert.equal(metadata.querySelectorAll('strong').length,5);
  assert.equal(metadata.querySelector('dd').textContent,'memory-ui-3');
  for(const row of metadata.children.slice(3))assert.match(row.querySelector('dd').textContent,/^\d{1,2} \S+ \d{4} \[\d{2}\.\d{2}\.\d{2}\]$/);
  assert.doesNotMatch($('messageContent').textContent,/Prediksi perangkat · belum diverifikasi/);
  assert.doesNotMatch($('profileReadings').textContent,/Prediksi perangkat · bukan verifikasi gangguan/);
 });
 const oldest=db.prepare("SELECT MIN(ts) AS t FROM telemetry WHERE origin_node_id='AURORA-PJUTS-01'").get().t-240000;
 db.prepare('INSERT INTO telemetry(origin_node_id,message_id,ts,received_at_ms,source_type,values_json,link_json)VALUES(?,?,?,?,?,?,?)').run('AURORA-PJUTS-01','memory-gap-check',oldest,oldest+3000,'physical',JSON.stringify(fixtureValues),'{}');
 let qualityFailure=false;
 const qualityRoot=new Element(),panel=new QualityPanel(qualityRoot,(url,options)=>qualityFailure?Promise.resolve(new Response('',{status:503})):fetcher(url,options));
 await panel.load('AURORA-PJUTS-01',{window:'all'});
 test('Quality retains its calculated gap count without the removed explanatory section',()=>{
  assert.equal(panel.data.gaps.length,1);assert.equal(panel.data.gaps[0].duration_ms,240000);
  assert.match(qualityRoot.querySelector('.quality-summary').textContent,/Jeda pengukuran1/);
  assert.equal(qualityRoot.querySelector('.quality-notes').open,false);
  assert.equal(qualityRoot.querySelector('.quality-gap-details'),null);
  assert.doesNotMatch(qualityRoot.textContent,/Rincian jeda|Interval 30 detik|bukan bukti paket hilang/);
  assert.equal(qualityRoot.querySelector('.quality-fields').children.length,4);
  for(const row of qualityRoot.querySelector('.quality-fields').children.slice(0,3))assert.match(row.querySelector('dd').textContent,/^\d{1,2} \S+ \d{4} \[\d{2}\.\d{2}\.\d{2}\]$/);
 });
 qualityRoot.querySelector('.quality-notes').open=true;
 qualityFailure=true;await panel.load('AURORA-PJUTS-01',{window:'all'});
 test('Failed quality refresh retains readings, open detail state and a clear failure warning',()=>{
  assert.match(qualityRoot.textContent,/Dashboard gagal mengambil data/);
  assert.match(qualityRoot.textContent,/Perhitungan jeda belum diperbarui/);
  assert.equal(qualityRoot.querySelector('.quality-notes').open,true);
  assert.equal(panel.data.gaps.length,1);
  assert.match(qualityRoot.querySelector('.quality-summary').textContent,/Jeda pengukuran1/);
  assert.doesNotMatch(qualityRoot.textContent,/perangkat offline/i);
 });
 test('Only lamp and environment temperatures appear in the main view and graph selectors',()=>{
  assert.equal(document.querySelector('.sensor-explanation'),null);assert.equal(document.querySelector('.chart-help'),null);
  assert.match($('selectedNode').textContent,/Suhu lampu/);assert.doesNotMatch($('selectedNode').textContent,/Suhu baterai|LM75/);assert.doesNotMatch($('profileReadings').textContent,/Suhu sensor [1245]/);assert.match($('profileReadings').textContent,/Suhu lingkungan/);assert.equal($('metricFilter').options.filter(o=>/Suhu/.test(o.textContent)).length,2);
 });
 const metricChoice=$('metricChoices').children.find(button=>button.textContent==='Panel surya · Tegangan (V)');
 metricChoice.click();await settle();
 test('Styled graph selector updates both chart controls and the requested metric',()=>{
  assert.equal($('metricFilter').value,'pv_voltage');assert.equal($('historyMetricFilter').value,'pv_voltage');
  assert.match($('metricPicker').querySelector('summary').textContent,/Panel surya · Tegangan/);
  assert.match($('historyMetricPicker').querySelector('summary').textContent,/Panel surya · Tegangan/);
  assert(requests.some(url=>url.includes('metric=pv_voltage')));
 });
 $('windowChoices').children.find(button=>button.textContent==='Pilih tanggal').click();await settle();
 test('Styled period selector preserves custom-date controls',()=>{
  assert.equal($('windowFilter').value,'custom');assert.equal($('customDates').hidden,false);
  assert.match($('windowPicker').querySelector('summary').textContent,/Pilih tanggal/);
 });
 $('windowChoices').children.find(button=>button.textContent==='Semua waktu').click();await settle();
 test('All-time selector restores history and public pages do not expose local metadata editing',()=>{
  assert.equal($('windowFilter').value,'all');assert.equal($('customDates').hidden,true);
  assert.equal($('areaInput').readOnly,true);assert.equal($('areaSave').hidden,true);
  assert($('history').children.length>=4);assert.equal($('historyChart').hidden,false);
 });
 const rangeBefore=qualityRoot.textContent;
 const beforeRequests=requests.length,historyBefore=$('history').textContent;
 const latestBefore=vm.runInContext('detail.node.measurement.message_id',ctx);
 const rangeStamp=vm.runInContext('qualityPanel.data.checked_at_ms',ctx);
 const oldTs=Date.now()-86400000;
 const late={schema_version:'0.1',origin_node_id:'AURORA-PJUTS-01',message_id:'late-for-refresh-test',ts:oldTs,source_type:'physical',values:fixtureValues};
 assert.equal((await worker.fetch(new Request('https://memory.invalid/api/telemetry',{method:'POST',headers:{Authorization:'Bearer '+env.INGEST_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(late)}),env)).status,201);
 await ctx.api.loadLatest();await settle();
 test('Fast refresh requests only latest and detects a late packet without replacing measured time',()=>{
  const newPaths=requests.slice(beforeRequests);assert.equal(newPaths.length,1);assert(newPaths[0].startsWith('/api/latest?'));
  assert.equal(vm.runInContext('detail.node.measurement.message_id',ctx),latestBefore);
  assert.match($('reportFreshness').textContent,/Ada kiriman baru/);
  assert.equal($('history').textContent,historyBefore);
  assert.equal(vm.runInContext('qualityPanel.data.checked_at_ms',ctx),rangeStamp);
 });
 const savedNode=$('selectedNode').textContent;failLatest=true;await ctx.api.loadLatest();await settle();
 test('Latest503 preserves readings with an explicit warning; successful latest recovers',()=>{
  assert.match($('selectedNode').textContent,/Data belum diperbarui/);assert.match($('profileReadings').textContent,/12,42/);
 });
 failLatest=false;await ctx.api.loadLatest();await settle();
 test('Snapshot recovery clears only its own failure and leaves reports available',()=>{
  assert.doesNotMatch($('selectedNode').textContent,/Data belum diperbarui/);assert.equal($('history').textContent,historyBefore);
 });
 await ctx.api.refreshReports();await settle();
 test('Explicit report refresh updates graph/history/complete-range quality and their calculation times',()=>{
  assert($('history').textContent.includes('late-for-refresh-test'));assert.match($('chartNote').textContent,/Dihitung/);
  assert.match($('qualityContent').textContent,/Jeda dihitung/);assert.doesNotMatch($('reportFreshness').textContent,/Ada kiriman baru/);
 });
 ctx.api.showOverview();await settle();const savedCatalog=$('catalog').textContent;
 failCatalog=true;await ctx.api.loadCatalog();await settle();
 test('Catalog failure retains the last successful catalog instead of showing zero nodes',()=>{
  assert.equal($('catalog').textContent,savedCatalog);assert.match($('catalogNote').textContent,/Daftar belum diperbarui/);
 });
 vm.runInContext('catalog=null;catalogRenderKey=null;renderCatalog()',ctx);
 test('First-load catalog failure is unavailable, never an invented empty registry',()=>{
  assert.match($('catalog').textContent,/Daftar perangkat belum dapat diambil/);assert.equal($('stats').children[3].querySelector('strong').textContent,'—');
 });
 failCatalog=false;await ctx.api.loadCatalog();await settle();
 test('Catalog recovery restores the one registered PJUTS',()=>{
  assert.match($('catalog').textContent,/AURORA-PJUTS-01/);assert.equal($('stats').children[3].querySelector('strong').textContent,'1');
 });

 test('SOC empty, zero, full and invalid retain distinct accessible indicators',()=>{
  for(const [input,present,expected] of [[undefined,false,'—'],['NA',false,'Belum tersedia'],[0,true,'0%'],[75,true,'75%'],[100,true,'100%'],[-1,false,'Nilai tidak valid'],[101,false,'Nilai tidak valid'],[NaN,false,'Nilai tidak valid']]){
   const root=new Element();deviceView.renderBatteryGroup(root,null,{soc:model.socReading(input)});
   assert.match(root.textContent,new RegExp(expected));const track=root.querySelector('.soc-track');assert.equal(track.getAttribute('role')==='progressbar',present);
   if(present){assert.equal(track.getAttribute('aria-valuenow'),String(input));assert.equal(track.children[0].getAttribute('style'),'width:'+input+'%');}else assert.equal(track.children.length,0);
  }
 });
 test('NTC3 zero, NA and absent use the one lamp temperature channel without LM75 fallback',()=>{
  const item={origin_node_id:'AURORA-PJUTS-01',source_type:'physical',values:{telemetry_profile:model.DEVICE_PROFILE,sensor_temperature_3:0,lm75_temperature:40}};
  assert.equal(model.deviceReading(item,'sensor_temperature_3').text,'0 °C');item.values.sensor_temperature_3='NA';assert.equal(model.deviceReading(item,'sensor_temperature_3').state,'unavailable');delete item.values.sensor_temperature_3;assert.equal(model.deviceReading(item,'sensor_temperature_3').state,'missing');
 });
 test('One, three and all known simultaneous reports render without a two-card cap',()=>{
  for(const codes of [[7],[1,4,7],Object.keys(model.ANOMALY_LABELS).map(Number)]){
   const root=new Element();deviceView.renderAnomalyCards(root,{state:'reported',reports:[...codes.map(code=>({code})),{code:codes[0]},{code:999},null]},{node:'AURORA-PJUTS-01',measuredAt:'4 Nov 2026 [12.00.00]',stale:true});
   assert.equal(root.querySelectorAll('.anomaly-card').length,codes.length);assert.match(root.textContent,/Data lama/);
   for(const code of codes)assert(root.textContent.includes(model.ANOMALY_LABELS[code]));
  }
  const item={origin_node_id:'AURORA-PJUTS-01',source_type:'physical',values:{anomaly_mask:129,anomaly_detected:true,prediction_code:999}};
  assert.deepEqual(model.reportedAnomalies(item).reports.map(r=>r.code),[7]);item.values.anomaly_mask=1;assert.equal(model.reportedAnomalies(item).state,'missing');delete item.values.anomaly_mask;item.values.prediction_code=7;assert.equal(model.reportedAnomalies(item).reports.length,1);
 });
 test('Absent algorithm result is not presented as normal',()=>{
  const root=new Element();deviceView.renderAnomalyCards(root,model.reportedAnomalies(null));assert.match(root.textContent,/Hasil deteksi belum tersedia/);assert.doesNotMatch(root.textContent,/Tidak ada anomali/);
 });
 test('Only the explicit device counter is shown; zero, duplicate samples and reset stay faithful',()=>{
  const item={origin_node_id:'AURORA-PJUTS-01',source_type:'physical',values:{telemetry_profile:model.DEVICE_PROFILE,motion_detected:true,lm75_temperature:31.87,lux_ambient:650}};
  const missing=new Element();deviceView.renderEnvironmentGroup(missing,item);
  assert.match(missing.textContent,/Akumulasi deteksi gerak—/);assert.doesNotMatch(missing.textContent,/Status PIR|Terdeteksi|Tidak terdeteksi|Kejadian gerak/);
  assert.match(missing.textContent,/Suhu lingkungan31,87/);
  for(const total of [0,42,42,0]){
   item.values.test_total=total;const root=new Element();deviceView.renderEnvironmentGroup(root,item,{bindings:{motionTotal:'test_total'}});
   assert(root.textContent.includes('Akumulasi deteksi gerak'+total));
  }
  item.values.test_total=-1;assert.equal(model.optionalReading(item,'test_total',{integer:true}).state,'invalid');
  item.source_type='simulated';assert.equal(model.optionalReading(item,'test_total',{integer:true}).state,'missing');
 });
 test('Lamp NTC3 and environmental LM75 are separate, valid at zero and never substituted',()=>{
  const item={origin_node_id:'AURORA-PJUTS-01',source_type:'physical',values:{telemetry_profile:model.DEVICE_PROFILE,sensor_temperature_3:0,lm75_temperature:0}};
  assert.equal(model.deviceReading(item,'sensor_temperature_3').text,'0 °C');assert.equal(model.deviceReading(item,'lm75_temperature').text,'0 °C');
  item.values.lm75_temperature='NA';assert.equal(model.deviceReading(item,'lm75_temperature').state,'unavailable');assert.equal(model.deviceReading(item,'sensor_temperature_3').state,'present');
  delete item.values.sensor_temperature_3;assert.equal(model.deviceReading(item,'sensor_temperature_3').state,'missing');
 });
 test('Temperature and raw channel API keys stay compatible; missing optional mappings remain explicit',()=>{
  assert.deepEqual(Object.values(model.OPTIONAL_BINDINGS),['soc','pir_cnt',null]);assert(model.DEVICE_METRICS.some(f=>f.key==='lm75_temperature'));assert(model.DEVICE_METRICS.some(f=>f.key==='sensor_temperature_5'));assert(model.VISIBLE_DEVICE_METRICS.some(f=>f.key==='lm75_temperature'));
 });
 test('Verified TX mask renders every active code; SOC and PIR counter bind to received fields',()=>{
  const item={origin_node_id:'AURORA-PJUTS-01',source_type:'physical',values:{telemetry_profile:model.DEVICE_PROFILE,anomaly_mask:(1<<1)|(1<<4)|(1<<7),prediction_code:7,anomaly_detected:true,soc:37.2,pir_cnt:12}};
  assert.deepEqual(model.reportedAnomalies(item).reports.map(r=>r.code),[1,4,7]);
  const root=new Element();deviceView.renderDeviceGroups(root,item);assert.match(root.textContent,/37,2%/);assert.match(root.textContent,/Akumulasi deteksi gerak12/);
  assert.equal(root.textContent.split('Akumulasi deteksi gerak').length,2);
  item.values.anomaly_mask=0x7ffe;assert.equal(model.reportedAnomalies(item).reports.length,14);
  item.values.anomaly_mask=-1;assert.equal(model.reportedAnomalies(item).state,'missing');
 });
 test('Shared period and CSV toolbar sits below tabs immediately before the charts, without clipping menus',()=>{
  assert(html.indexOf('id="conditionTab"')<html.indexOf('class="panel report-controls"'));
  assert(html.indexOf('class="panel report-controls"')<html.indexOf('id="conditionView"'));
  assert(html.indexOf('id="profileReadings"')<html.indexOf('class="panel report-controls"'));
  assert.match(html,/\.report-controls \{ overflow:visible; position:relative; z-index:4; \}/);
  assert.equal(document.querySelectorAll('#windowFilter').length,1);
 });
 completed=true;
}finally{db.close();fs.writeFileSync('evidence/public-dashboard-check.json',JSON.stringify({checked_at:new Date().toISOString(),scope:'Actual module with DOM stand-in and loopback API; not visual/browser verification',checks,all_passed:completed},null,2)+'\n');}
console.log('Public dashboard flow checks passed: '+checks.length);
