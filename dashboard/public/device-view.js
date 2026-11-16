import { DEVICE_FIELDS, PRIMARY_KEYS, OPTIONAL_BINDINGS, deviceReading, optionalReading, reportedAnomalies, ANOMALY_LABELS, isVisibleMeasurement } from './device-model.js';
const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);if(cls)node.className=cls;return node;};
function readingBox(label,reading,title){
 const box=el('div',undefined,'value'),name=el('small',label),value=el('strong',reading.text);
 if(title)name.title=title;if(reading.state!=='present')value.className='unavailable-reading';
 box.append(name,value);return box;
}
export function deviceGrid(measurement,fields){
 const grid=el('div',undefined,'values');
 for(const field of fields)grid.append(readingBox(field.label,deviceReading(measurement,field.key),field.radio));
 return grid;
}
export function primaryDeviceGrid(measurement){return deviceGrid(measurement,PRIMARY_KEYS.map(key=>DEVICE_FIELDS.find(field=>field.key===key)));}
export function renderBatteryGroup(root,measurement){
 const section=el('section',undefined,'card profile-card battery-card');section.setAttribute('aria-label','Baterai');section.append(el('h3','Baterai'));
 section.append(deviceGrid(measurement,DEVICE_FIELDS.filter(field=>['battery_voltage','battery_current'].includes(field.key))));
 root.append(section);return section;
}
export function renderEnvironmentGroup(root,measurement,{bindings=OPTIONAL_BINDINGS}={}){
 const section=el('section',undefined,'card profile-card environment-card');section.setAttribute('aria-label','Lingkungan');section.append(el('h3','Lingkungan'));
 const grid=deviceGrid(measurement,DEVICE_FIELDS.filter(field=>field.group==='Lingkungan'&&field.key!=='pir_cnt'));
 grid.append(readingBox('Akumulasi deteksi gerak',optionalReading(measurement,bindings.motionTotal,{integer:true})));
 section.append(grid);root.append(section);return section;
}
export function renderAnomalyCards(root,result,{node='',measuredAt='',stale=false}={}){
 root.replaceChildren();
 // The UI accepts a normalized list; the live adapter supplies documented reports only.
 const reports=(result?.reports||[]).filter(report=>report&&Number.isSafeInteger(report.code)&&Object.hasOwn(ANOMALY_LABELS,report.code));
 const seen=new Set();
 for(const report of reports){
  if(seen.has(report.code))continue;seen.add(report.code);
  const card=el('article',undefined,'anomaly-card');card.append(el('strong',ANOMALY_LABELS[report.code]));
  if(node)card.append(el('span',node,'anomaly-node'));
  if(measuredAt)card.append(el('span','Diukur '+measuredAt,'meta'));
  if(stale)card.append(el('span','Data lama','badge stale'));
  root.append(card);
 }
 if(!seen.size)root.append(el('p',result?.state==='none'?'Tidak ada anomali dilaporkan.':'Hasil deteksi belum tersedia.','anomaly-empty'));
}
export function renderDeviceGroups(root,measurement,{bindings=OPTIONAL_BINDINGS}={}){
 root.replaceChildren();renderBatteryGroup(root,measurement,{bindings});renderEnvironmentGroup(root,measurement,{bindings});
 for(const group of ['Panel surya','Rangkaian utama']){
  const section=el('section',undefined,'card profile-card');section.setAttribute('aria-label',group);
  section.append(el('h3',group),deviceGrid(measurement,DEVICE_FIELDS.filter(field=>field.group===group)));root.append(section);
 }
}
export {reportedAnomalies};
