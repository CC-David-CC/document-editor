import assert from 'node:assert/strict';
import {test} from 'node:test';
import {importText} from '../text-import.mjs';

const bytes=text=>new TextEncoder().encode(text);
const textOf=paragraph=>paragraph.content?.[0].text??'';

test('literal text stays out of HTML parsing and preserves paragraph breaks',()=>{
 const doc=importText(bytes('\uFEFFRésumé\r\n\r\n<b>note</b>\r☀\t☀\n'));
 assert.equal(doc.type,'doc');
 assert.ok(doc.content.every(n=>n.type==='paragraph'));
 assert.deepEqual(doc.content.map(textOf),['Résumé','','<b>note</b>','☀\t☀','']);
 assert.deepEqual(doc.content[2].content,[{type:'text',text:'<b>note</b>'}]);
 assert.deepEqual(importText(bytes('')).content,[{type:'paragraph'}]);
});

test('reject malformed UTF-8 and binary control characters',()=>{
 assert.throws(()=>importText(new Uint8Array([0xff,0xff])),/UTF-8/);
 assert.throws(()=>importText(bytes('text\0rest')),/control characters/);
});

test('bound byte and line counts without truncation',()=>{
 assert.equal(importText(bytes('\n'.repeat(9999))).content.length,10000);
 assert.throws(()=>importText(bytes('\n'.repeat(10000))),/10,000/);
 assert.equal(textOf(importText(bytes('x'.repeat(1024*1024))).content[0]).length,1024*1024);
 assert.throws(()=>importText(bytes('é'.repeat(512*1024+1))),/1 MiB/);
});
