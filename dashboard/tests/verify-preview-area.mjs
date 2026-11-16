import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEnvironment } from './public-env.mjs';
import { createAreaStore, handleAreaRequest } from '../preview-area.mjs';

const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'aurora-area-'));
const {db}=createEnvironment(), checks=[];
const file=path.join(temporary,'areas.json'), store=createAreaStore(db,file);
const check=(name,run)=>{run();checks.push({name,passed:true});};
const area=node=>db.prepare('SELECT area_code FROM node_state WHERE origin_node_id=?').get(node).area_code;
async function request({origin='http://127.0.0.1:8873',type='application/json',method='POST',raw=JSON.stringify({node:'AURORA-PJUTS-01',area_code:'Yogyakarta'})}={}) {
  const req={method,headers:{origin,'content-type':type},async *[Symbol.asyncIterator](){yield Buffer.from(raw);}};
  const response={writeHead(status){this.status=status;},end(body){this.body=JSON.parse(body);}};
  await handleAreaRequest(req,response,store,'http://127.0.0.1:8873');return response;
}
try {
  check('All known nodes start in Yogyakarta, without adding telemetry',()=>{
    assert(db.prepare('SELECT area_code FROM node_state').all().every(row=>row.area_code==='Yogyakarta'));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telemetry').get().n,0);
  });
  check('Per-node edit persists across reload and does not change other nodes',()=>{
    assert.equal(store.update('AURORA-PJUTS-01','  Bantul  ').status,200);
    assert.equal(area('AURORA-PJUTS-01'),'Bantul');assert.equal(area('AURORA-PJUTS-02'),'Yogyakarta');
    createAreaStore(db,file);assert.equal(area('AURORA-PJUTS-01'),'Bantul');
  });
  check('Invalid input and unknown nodes never overwrite saved regions',()=>{
    for(const input of ['',null,'a'.repeat(81),'Yogya\n'])assert.equal(store.update('AURORA-PJUTS-01',input).status,400);
    assert.equal(store.update('NOT-A-NODE','Yogyakarta').status,404);assert.equal(area('AURORA-PJUTS-01'),'Bantul');
  });
  check('Storage failure reports failure without updating the displayed database value',()=>{
    const blocked=path.join(temporary,'not-a-directory');fs.writeFileSync(blocked,'x');
    const failing=createAreaStore(db,path.join(blocked,'areas.json'));
    assert.equal(failing.update('AURORA-PJUTS-01','Sleman').status,503);
    assert.equal(area('AURORA-PJUTS-01'),'Yogyakarta');
  });
  const replies=await Promise.all([
    request({origin:'https://other.invalid'}),request({type:'text/plain'}),request({method:'GET'}),request({raw:'{'}),request({raw:' '.repeat(2049)}),request(),
  ]);
  check('Only same-origin bounded JSON POST can edit the local preview',()=>{
    assert.deepEqual(replies.map(reply=>reply.status),[403,403,405,400,413,200]);
    assert.equal(area('AURORA-PJUTS-01'),'Yogyakarta');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telemetry').get().n,0);
  });
  console.log('Local region checks passed: '+checks.length);
} finally {
  db.close();fs.rmSync(temporary,{recursive:true,force:true});
  fs.writeFileSync('evidence/preview-area-check.json',JSON.stringify({scope:'Temporary host storage and memory SQL; no cloud writes',checks},null,2)+'\n');
}
