// Disposable in-memory SQL only. Never sends telemetry or reads deployment credentials.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
export function createEnvironment({readCache=false}={}) {
 const db=new DatabaseSync(':memory:');
 for(const file of fs.readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('migrations/'+file,'utf8'));
 const statement=(sql,args=[])=>({bind:(...a)=>statement(sql,a),first:async()=>db.prepare(sql).get(...args)??null,all:async()=>({results:db.prepare(sql).all(...args)}),run:async()=>{const r=db.prepare(sql).run(...args);return{meta:{changes:Number(r.changes)}};}});
 const types={html:'text/html; charset=utf-8',js:'text/javascript',png:'image/png',ttf:'font/ttf'};
 const env={DISABLE_READ_CACHE:!readCache,DB:{prepare:sql=>statement(sql)},INGEST_TOKEN:'memory-only-test-token',ASSETS:{fetch:async request=>{const pathname=new URL(request.url).pathname;const file='public'+pathname;if(!fs.existsSync(file)||!fs.statSync(file).isFile())return new Response('Not found',{status:404});return new Response(fs.readFileSync(file),{headers:{'Content-Type':types[file.split('.').at(-1)]||'application/octet-stream'}});}}};
 return {db,env};
}
