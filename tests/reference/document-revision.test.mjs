import assert from 'node:assert/strict';
import {test} from 'node:test';
import {matchesReport,reportContext,selectedReport,writeReportFile} from '../../report-revision.mjs';

const temporary={storage:'temporary'};
const digest='a'.repeat(64),revision='00000000-1111-2222-3333-444444444444.1';
const current={version:digest,sha256:digest,acceptedRevision:revision};
const path='/Morning.codidoc';

test('identical temporary bytes cannot replace the bound entry',()=>{
 assert.equal(matchesReport(temporary,current,current),true);
 for(const file of [{...current,acceptedRevision:'other.1'},{...current,version:'different'},{version:digest}]){
  assert.equal(matchesReport(temporary,current,file),false);
  assert.equal(matchesReport(temporary,file,current),false);
 }
 const launch=reportContext(temporary,path,'guest',current);
 assert.equal(launch.acceptedRevision,revision);
 assert.equal(launch.sha256,digest);
 assert.equal(selectedReport(launch,current),true);
 assert.equal(selectedReport(launch,{...current,acceptedRevision:'other.1'}),false);
 assert.equal(selectedReport({sha256:digest},current),true);
});

test('temporary replacement forwards the exact observed revision and fails closed if unbound',async()=>{
 const writes=[];
 const context={...temporary,files:{write:(...args)=>writes.push(args)}};
 const signal=new AbortController().signal;
 await assert.rejects(writeReportFile(context,path,'data',{version:digest},signal),/Save As/);
 assert.equal(writes.length,0);
 await writeReportFile(context,path,'data',current,signal);
 assert.deepEqual(writes[0],[path,'data',digest,{previousRevision:revision,signal}]);
 await writeReportFile(context,path,'copy',null,signal);
 assert.deepEqual(writes[1],[path,'copy',null,{signal}]);
});

test('account mirror keeps its own unique version guard',async()=>{
 const calls=[];
 const context={storage:'mirror',files:{write:(...args)=>calls.push(args)}};
 const source={version:'saved',sha256:digest};
 assert.deepEqual(reportContext(context,path,'user',source),{path,owner:'user',storage:'mirror',version:1});
 assert.equal(matchesReport(context,source,{...source,version:'replacement'}),false);
 assert.equal(matchesReport(context,source,source),true);
 const signal=new AbortController().signal;
 await writeReportFile(context,path,'changed',source,signal);
 assert.deepEqual(calls,[[path,'changed','saved',{signal}]]);
});
