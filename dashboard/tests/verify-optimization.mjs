import fs from 'node:fs';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import worker from '../src/worker.js';
import baselineWorker from './support/optimization-baseline/src/worker.js';
import {createEnvironment} from './public-env.mjs';
import {invalidateReadCache,cachedRead} from '../src/read-cache.js';
import {RefreshLoop,singleFlight} from '../public/refresh-loop.js';
const checks=[],benchmarks=[];
async function check(name,run){await run();checks.push({name,passed:true});}
const url='https://host.invalid',node='AURORA-PJUTS-01';
const req=(env,path,options={})=>worker.fetch(new Request(url+path,options),env);
const post=(env,p,token=env.INGEST_TOKEN)=>req(env,'/api/telemetry',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(p)});
const values={telemetry_profile:'pjuts-radio-draft-1',lux_ambient:0,battery_current:-0.311,sensor_temperature_2:'NA',prediction_code:99,prediction_label:'UNKNOWN'};
const payload=(id,ts,extra={})=>({schema_version:'0.1',origin_node_id:node,message_id:id,ts,source_type:'physical',values:{...values,...extra}});
function instrument(env){const original=env.DB,trace=[];const prepared=(sql,args=[])=>({bind:(...a)=>prepared(sql,a),first:async()=>{trace.push({sql,args});return original.prepare(sql).bind(...args).first();},all:async()=>{trace.push({sql,args});return original.prepare(sql).bind(...args).all();},run:async()=>{trace.push({sql,args});return original.prepare(sql).bind(...args).run();}});env.DB={prepare:sql=>prepared(sql)};return trace;}
await check('Backfill preserves all raw rows and fixes counters using physical source only',()=>{
 const db=new DatabaseSync(':memory:');for(const f of fs.readdirSync('baseline/migrations').sort())db.exec(fs.readFileSync('baseline/migrations/'+f,'utf8'));
 const insert=db.prepare('INSERT INTO telemetry(origin_node_id,message_id,ts,received_at_ms,source_type,values_json,link_json)VALUES(?,?,?,?,?,?,?)');
 for(const [id,ts,source,anomaly]of[['real-latest',2000,'physical',true],['simulated',3000,'simulated',true],['late',1000,'physical',false]])insert.run(node,id,ts,ts+300,source,JSON.stringify({...values,anomaly_detected:anomaly}),'{}');
 db.exec(fs.readFileSync('migrations/0004_physical_catalog.sql','utf8'));
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telemetry').get().n,3);
 const state=db.prepare('SELECT * FROM node_state WHERE origin_node_id=?').get(node);
 assert.equal(state.total_messages,2);assert.equal(state.anomaly_events,1);assert.equal(state.latest_message_id,'real-latest');assert.equal(state.latest_ts,2000);assert.equal(state.last_received_at_ms,2300);
 insert.run(node,'later-simulation',4000,4300,'simulated',JSON.stringify(values),'{}');
 assert.equal(db.prepare('SELECT total_messages FROM node_state WHERE origin_node_id=?').get(node).total_messages,2);db.close();
});
await check('Latest returns an existing empty node, with one primary-key query and no history',async()=>{
 const {db,env}=createEnvironment();const trace=instrument(env);const r=await req(env,'/api/latest?node='+node);assert.equal(r.status,200);const data=await r.json();
 assert.equal(data.node.total_messages,0);assert.equal(data.node.measurement,null);assert.equal(trace.length,1);assert(!trace[0].sql.includes('telemetry'));
 const plan=db.prepare('EXPLAIN QUERY PLAN '+trace[0].sql).all(...trace[0].args);assert(plan.some(p=>/SEARCH node_state USING INDEX/.test(p.detail)));db.close();
});
await check('Late packets, NA, zero, signed channels, unknown result and duplicate stay correct',async()=>{
 const {db,env}=createEnvironment();const now=Date.now();const p=payload('latest',now-5000,{anomaly_detected:true});
 assert.equal((await post(env,p)).status,201);const before=await(await req(env,'/api/latest?node='+node)).json();
 assert.deepEqual(before.node.measurement.values,p.values);assert.equal(before.node.anomaly_events,1);
 assert.equal((await post(env,p)).status,200);const duplicate=await(await req(env,'/api/latest?node='+node)).json();assert.equal(duplicate.revision,before.revision);
 assert.equal((await post(env,payload('late',now-200000))).status,201);const late=await(await req(env,'/api/latest?node='+node)).json();
 assert.equal(late.node.total_messages,2);assert.notEqual(late.revision,before.revision);assert.equal(late.node.measurement.message_id,'latest');assert.equal(late.node.measurement.ts,p.ts);
 assert.equal((await post(env,{...p,values:{x:99}})).status,409);assert.equal((await(await req(env,'/api/latest?node='+node)).json()).node.total_messages,2);
 for(const source of ['simulated','unknown'])assert.equal((await post(env,{...p,source_type:source})).status,400);
 for(const other of ['AURORA-DEMO-ESP32','AURORA-PJUTS-02'])assert.equal((await req(env,'/api/latest?node='+other)).status,404);
 assert.equal((await req(env,'/api/latest?node='+node+'&bad=1')).status,400);db.close();
});
await check('Success cache is bounded by TTL and a stored packet invalidates latest immediately',async()=>{
 const {db,env}=createEnvironment({readCache:true});const trace=instrument(env);const realNow=Date.now;let now=realNow();Date.now=()=>now;
 try{
  await req(env,'/api/latest?node='+node);await req(env,'/api/latest?node='+node);assert.equal(trace.length,1);
  now+=5001;await req(env,'/api/latest?node='+node);assert.equal(trace.length,2);
  const p=payload('fresh',now-1000);await post(env,p);const r=await(await req(env,'/api/latest?node='+node)).json();assert.equal(r.node.total_messages,1);
  const n=trace.length;await req(env,'/api/latest?node='+node);assert.equal(trace.length,n);
 }finally{Date.now=realNow;db.close();}
});
await check('Concurrent same-key GETs share one DB read; errors are never cached as successes',async()=>{
 const {db,env}=createEnvironment({readCache:true});const original=env.DB;let count=0,fail=false;
 env.DB={prepare(sql){
   const statement=original.prepare(sql);
   return {bind(...args){
     const bound=statement.bind(...args);
     return {async first(){count++;await Promise.resolve();if(fail)throw Error('mock 503');return bound.first();}};
   }};
 }};
 const responses=await Promise.all([req(env,'/api/latest?node='+node),req(env,'/api/latest?node='+node)]);assert(responses.every(r=>r.status===200));assert.equal(count,1);
 invalidateReadCache(env);fail=true;assert.equal((await req(env,'/api/latest?node='+node)).status,503);assert.equal((await req(env,'/api/latest?node='+node)).status,503);assert.equal(count,3);
 fail=false;assert.equal((await req(env,'/api/latest?node='+node)).status,200);assert.equal(count,4);db.close();
});
await check('Cache generation prevents an in-flight old response from repopulating after insertion',async()=>{
 const {db,env}=createEnvironment({readCache:true});let release;const first=cachedRead(env,'race',5000,()=>new Promise(resolve=>release=resolve));
 invalidateReadCache(env);release(new Response('old'));assert.equal(await(await first).text(),'old');
 let called=0;const newer=await cachedRead(env,'race',5000,async()=>{called++;return new Response('new');});assert.equal(await newer.text(),'new');assert.equal(called,1);
 let big=0;for(let i=0;i<2;i++)await cachedRead(env,'too-large',5000,async()=>{big++;return new Response('x'.repeat(530000));});assert.equal(big,2);db.close();
});
await check('History cache distinguishes cursors, range, metric, revision and separate databases',async()=>{
 const {db,env}=createEnvironment({readCache:true});const now=Date.now();for(let i=0;i<103;i++)await post(env,payload('row-'+i,now-10000000+i*30000,{lux_ambient:i}));
 const all=await(await req(env,'/api/dashboard?node='+node+'&window=all')).json();assert.equal(all.history.length,100);assert(all.history_next_cursor);
 const page=await(await req(env,'/api/dashboard?node='+node+'&window=all&history_cursor='+all.history_next_cursor)).json();assert.equal(page.history.length,3);
 const empty=await(await req(env,'/api/dashboard?node='+node+'&window=custom&from=1&to=2')).json();assert.equal(empty.history.length,0);
 const a=await(await req(env,'/api/trend?node='+node+'&window=all&metric=lux_ambient')).json();const b=await(await req(env,'/api/trend?node='+node+'&window=all&metric=battery_current')).json();assert.notEqual(a.metric,b.metric);assert(a.calculated_at_ms);
 const late=payload('late-revision',now-12000000);await post(env,late);const changed=await(await req(env,'/api/dashboard?node='+node+'&window=all')).json();assert.notEqual(all.revision,changed.revision);
 const other=createEnvironment({readCache:true});assert.equal((await(await req(other.env,'/api/latest?node='+node)).json()).node.total_messages,0);other.db.close();db.close();
});
await check('Quality uses the complete range beyond page one, and preserves timing issues',async()=>{
 const {db,env}=createEnvironment();const now=Date.now(),start=now-10000000;
 for(let i=0;i<103;i++)await post(env,payload('quality-'+i,start+i*30000+(i>=1?240000:0)));
 await post(env,payload('future',now+1000));await post(env,payload('negative-delay',now+500));
 const validTs=start+50*30000+240000;const direct=db.prepare('INSERT INTO telemetry(origin_node_id,message_id,ts,received_at_ms,source_type,values_json,link_json)VALUES(?,?,?,?,?,?,?)');direct.run(node,'negative-valid',validTs,validTs-1000,'physical',JSON.stringify(values),'{}');direct.run(node,'invalid-time',0,now,'physical',JSON.stringify(values),'{}');
 const r=await(await req(env,'/api/quality?node='+node+'&window=all')).json();assert.equal(r.range_measurements,107);assert.equal(r.excluded_invalid,1);assert.equal(r.negative_delays,1);assert.equal(r.gaps.length,1);assert.equal(r.gaps[0].duration_ms,270000);assert.equal(r.excluded_future,2);assert(r.checked_at_ms);assert(r.revision);db.close();
});
await check('Snapshot query count and access plan remain constant with 10x history',async()=>{
 for(const size of [1000,10000]){
  const {db,env}=createEnvironment();const trace=instrument(env);const insert=db.prepare('INSERT INTO telemetry(origin_node_id,message_id,ts,received_at_ms,source_type,values_json,link_json)VALUES(?,?,?,?,?,?,?)');const now=Date.now();
  db.exec('BEGIN');for(let i=0;i<size;i++)insert.run(node,'scale-'+i,now-size*8000+i*8000,now-size*8000+i*8000+100,'physical',JSON.stringify(values),'{}');db.exec('COMMIT');
  await req(env,'/api/latest?node='+node);assert.equal(trace.length,1);assert(!trace[0].sql.includes('telemetry'));const plan=db.prepare('EXPLAIN QUERY PLAN '+trace[0].sql).all(...trace[0].args);assert(plan.some(p=>/SEARCH node_state USING INDEX/.test(p.detail)));
  const optimized=trace.splice(0);const before=await baselineWorker.fetch(new Request(url+'/api/dashboard?node='+node+'&window=all'),env);assert.equal(before.status,200);
  const baseline=trace.splice(0);benchmarks.push({history_rows:size,latest_statements:optimized.length,latest_plan:plan.map(p=>p.detail),baseline_dashboard_statements:baseline.length,baseline_has_window_history_scan:baseline.some(x=>x.sql.includes('ROW_NUMBER()'))});
  assert(baseline.some(x=>x.sql.includes('ROW_NUMBER()')));db.close();
 }
});
await check('Polling is visible-only, single-flight and backs off to a bounded delay',async()=>{
 let visible=true,count=0,release;const timers=new Map(),delays=[];let id=0;
 const loop=new RefreshLoop(()=>{count++;return new Promise(resolve=>release=resolve);},{visible:()=>visible,setTimer:(f,delay)=>{delays.push(delay);timers.set(++id,f);return id;},clearTimer:key=>timers.delete(key)});
 const pending=loop.start();assert.equal(count,1);loop.wake();loop.wake();assert.equal(count,1);release(false);await pending;assert.equal(delays.at(-1),10000);
 let next=loop.wake();release(false);await next;assert.equal(delays.at(-1),20000);
 visible=false;loop.wake();assert.equal(count,2);assert.equal(timers.size,0);
 visible=true;next=loop.wake();release(true);await next;assert.equal(delays.at(-1),5000);loop.stop();assert.equal(timers.size,0);
});
await check('Request single-flight keeps different keys separate and releases failures',async()=>{
 const flight=singleFlight();let calls=0;const task=async()=>{calls++;return 1;};await Promise.all([flight('a',task),flight('a',task),flight('b',task)]);assert.equal(calls,2);
 await assert.rejects(flight('bad',async()=>{throw Error('failure');}));assert.equal(await flight('bad',task),1);
});
fs.writeFileSync('evidence/optimization-checks.json',JSON.stringify({checked_at:new Date().toISOString(),scope:'Host SQLite, mock fetch and fake timers; not Cloudflare rows_read or hardware measurement',checks,benchmarks},null,2)+'\n');
console.log('Optimization checks passed:',checks.length);
