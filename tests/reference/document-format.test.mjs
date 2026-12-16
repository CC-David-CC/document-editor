import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DEFAULT_REPORT_NAME,FORMAT,REPORT_EXTENSION,readReport,reportPath} from '../../report-format.mjs';

const context={path:value=>value};
const source='/Notes/Shift.doc';
const rich={type:'doc',content:[{type:'heading',attrs:{level:1},content:[{type:'text',text:'Zürich'}]}]};
const bytes=text=>new TextEncoder().encode(text);
const report=bytes(JSON.stringify({format:FORMAT,document:rich}));

test('only native report paths are writable, including from old windows',()=>{
 assert.equal(DEFAULT_REPORT_NAME,'Untitled.codidoc');
 assert.equal(reportPath(context,'Shift',source),'/Notes/Shift.codidoc');
 assert.equal(reportPath(context,'Archive/Plan.CODIDOC',source),'/Archive/Plan.CODIDOC');
 for(const target of [source,'Morning.docx',' /Archive/PLAN.DOC ','test.CODIDOC.docx','Note.pdf'])
  assert.throws(()=>reportPath(context,target,source),/\.codidoc.*WordCraft.*\.docx/);
 for(const target of ['', '  ', 'Archive/'])assert.throws(()=>reportPath(context,target,source));
 assert.equal(reportPath(context,'/Notes/Plan.CODIDOC',source).replace(REPORT_EXTENSION,'.pdf'),'/Notes/Plan.pdf');
});

test('native and legacy Codi reports keep the document model and suggest migration only for .doc',()=>{
 for(const name of [source,'/Notes/Shift.DOC']){
  const {document,saveAs}=readReport(name,report);
  assert.deepEqual(document,rich);
  assert.equal(saveAs,'/Notes/Shift.codidoc');
  assert.equal(reportPath(context,saveAs,source),saveAs);
 }
 assert.deepEqual(readReport('/native.codidoc',report),{document:rich,saveAs:null});
});

test('Word containers and damaged reports never become native reports by extension alone',()=>{
 const binary=new Uint8Array([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]);
 const zip=new Uint8Array([0x50,0x4b,0x03,0x04]);
 for(const data of [binary,zip,bytes('{}'),bytes('{"format":"codi-document/1"}')])
  assert.throws(()=>readReport(source,data),/Word.*\.doc.*WordCraft/);
 for(const data of [zip,report])assert.throws(()=>readReport('/Plan.docx',data),/WordCraft/);
 assert.throws(()=>readReport('/Untitled.codidoc',bytes('{"format":')),/valid Codi document/);
});
