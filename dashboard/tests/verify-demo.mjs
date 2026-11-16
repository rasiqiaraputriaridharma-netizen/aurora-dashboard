// Regression for the retired demo: in-memory Worker only, no cloud POST or secrets.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {createEnvironment} from './public-env.mjs';
import {PRIMARY_NODE_ID,DEMO_NODE_ID,isVisibleMeasurement,sourceLabel} from '../public/source-policy.js';
const {db,env}=createEnvironment(),checks=[];
env.DEMO_INGEST_TOKEN='retired-memory-token';
const request=(path,opts={})=>worker.fetch(new Request('https://memory.invalid'+path,opts),env);
const physical={schema_version:'0.1',origin_node_id:PRIMARY_NODE_ID,message_id:'host-only-1',ts:Date.now()-1000,source_type:'physical',values:{lux_ambient:0,battery_current:-0.311,sensor_temperature_2:'NA'}};
const post=(p,token=env.INGEST_TOKEN)=>request('/api/telemetry',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(p)});
async function check(name,fn){await fn();checks.push({name,passed:true});}
try{
 await check('Retired demo token cannot authenticate any ingestion',async()=>{
  for(const p of [physical,{...physical,origin_node_id:DEMO_NODE_ID,source_type:'simulated'}])assert.equal((await post(p,env.DEMO_INGEST_TOKEN)).status,401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telemetry').get().n,0);
 });
 await check('Main token cannot submit simulated data or any other node',async()=>{
  for(const [node,source] of [[PRIMARY_NODE_ID,'simulated'],[DEMO_NODE_ID,'simulated'],[DEMO_NODE_ID,'physical'],['AURORA-PJUTS-02','physical'],['UNREGISTERED','physical']]){
   const r=await post({...physical,origin_node_id:node,source_type:source});assert.equal(r.status,400);assert.match((await r.json()).detail,/AURORA-PJUTS-01/);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telemetry').get().n,0);
 });
 await check('PJUTS-01 still supports stored, duplicate and conflict with main authentication',async()=>{
  let r=await post(physical);assert.equal(r.status,201);assert.deepEqual(await r.json(),{status:'stored',message_id:physical.message_id});
  r=await post(physical);assert.equal(r.status,200);assert.equal((await r.json()).status,'duplicate');
  assert.equal((await post({...physical,values:{lux_ambient:10}})).status,409);
 });
 // Deliberately bypass the API in this disposable DB to audit all read paths against old rows.
 for(const [node,source] of [[DEMO_NODE_ID,'simulated'],['AURORA-PJUTS-02','physical'],[PRIMARY_NODE_ID,'simulated']])db.prepare('INSERT INTO telemetry(origin_node_id,message_id,ts,received_at_ms,source_type,values_json,link_json) VALUES(?,?,?,?,?,?,?)').run(node,'excluded-'+node,Date.now(),Date.now(),source,JSON.stringify(physical.values),'{}');
 await check('Registry, summary and filters expose only the physical PJUTS-01',async()=>{
  const c=await(await request('/api/nodes')).json();assert.deepEqual(c.nodes.map(n=>n.origin_node_id),[PRIMARY_NODE_ID]);assert.equal(c.total,1);assert.equal(c.summary.nodes,1);assert.equal(c.summary.messages,1);
  assert.equal((await(await request('/api/nodes?search=DEMO')).json()).total,0);
  assert.equal((await(await request('/api/nodes?search=PJUTS-02')).json()).total,0);
 });
 await check('Removed nodes cannot be read through detail, quality, graph, message or export',async()=>{
  for(const node of [DEMO_NODE_ID,'AURORA-PJUTS-02'])for(const path of [`/api/dashboard?node=${node}&window=all`,`/api/quality?node=${node}&window=all`,`/api/trend?node=${node}&window=all&metric=lux_ambient`,`/api/message?node=${node}&message_id=excluded-${node}`,`/api/export?node=${node}`])assert.equal((await request(path)).status,404,path);
 });
 await check('Current node history, quality and CSV exclude archived simulation',async()=>{
  const d=await(await request('/api/dashboard?node='+PRIMARY_NODE_ID+'&window=all')).json();assert.equal(d.history.length,1);assert.deepEqual(d.history[0].values,physical.values);
  const q=await(await request('/api/quality?node='+PRIMARY_NODE_ID+'&window=all')).json();assert.equal(q.range_measurements,1);
  const csv=await(await request('/api/export?node='+PRIMARY_NODE_ID)).text();assert(!csv.includes('excluded-'));assert(csv.includes('-0.311'));assert(csv.includes('NA'));
 });
 await check('Public measurement model accepts only the commissioned physical source',async()=>{
  assert(isVisibleMeasurement(physical));assert.equal(sourceLabel(physical),'Perangkat');
  const demo={...physical,origin_node_id:DEMO_NODE_ID,source_type:'simulated'};assert(!isVisibleMeasurement(demo));assert.equal(sourceLabel(demo),'—');
 });
 console.log('Single-node/demo-retirement checks passed: '+checks.length);
}finally{
 db.close();fs.writeFileSync('evidence/single-node-checks.json',JSON.stringify({checked_at:new Date().toISOString(),scope:'Disposable host database; no cloud telemetry',checks},null,2)+'\n');
}
