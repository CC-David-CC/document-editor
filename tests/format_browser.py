"""Offline format and recovery checks. Pass the app builder output directory."""
from hashlib import sha256
import json
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright


HTML = r'''<meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1">
<link rel=stylesheet href="/index.css">
<style>body{margin:0} .window-content{height:100vh;width:100vw;box-sizing:border-box}</style>
<body><script type=module>
import {mount} from '/index.mjs';
const make=(tag,cls='',text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text});
const textButton=(label,onclick,cls)=>Object.assign(make('button',cls,label),{onclick});
const appInput=(label,v)=>{const x=make('input');x.value=v;x.setAttribute('aria-label',label);return x};
const encode=text=>new TextEncoder().encode(text);
const report=encode(JSON.stringify({format:'codi-document/1',document:{type:'doc',content:[
 {type:'heading',attrs:{level:1},content:[{type:'text',text:'Briefing'}]},
 {type:'paragraph',content:[{type:'text',text:'Zürich',marks:[{type:'bold'}]}]}]}}));
const legacy='/Notes/Shift.DOC',native='/Notes/Shift.codidoc';
const data=new Map([[legacy,report],[native,encode('existing')],['/Word.doc',new Uint8Array([208,207,17,224])],
 ['/Word.docx',new Uint8Array([80,75,3,4])],['/Untitled.codidoc',encode('{"format":')]]);
const test=window.test={data,selected:legacy,writes:[],questions:[],accepted:false};
const versions=new Map([...data.keys()].map(k=>[k,1]));
const files={
 subscribe:()=>()=>{},
 stat:async p=>{if(!data.has(p))throw Error('File not found.');return {version:versions.get(p),sha256:String(versions.get(p)),acceptedRevision:"entry."+versions.get(p)}},
 read:async p=>({...await files.stat(p),data:data.get(p)}),
 write:async(p,bytes,version,options)=>{
  if(version!==null&&options.previousRevision!=='entry.'+version)throw Error('Missing identity.');
  if((versions.get(p)??null)!==version)throw Error('Version mismatch.');
  test.writes.push([p,version]);data.set(p,bytes);versions.set(p,(version??0)+1);
  return files.stat(p);
 }
};
const context={path:p=>p,storage:'temporary',valid:()=>true,files};
const w=test.w={};
if(location.search)w.launchContext={path:'/Untitled.codidoc',owner:'guest'};
const view=mount({w,signal:new AbortController().signal,
 desktop:{openPdfPreview:(_,bytes,target)=>test.preview=[target,new TextDecoder().decode(bytes.slice(0,5))]},
 storage:{mirrorFileContext:async()=>context,signedInSubject:()=> 'guest',pickFile:async()=>test.selected},
 ui:{make,textButton,appInput,confirm:async msg=>{test.questions.push(msg);return test.accepted}}});
document.body.append(view.element);
</script>'''


def run(browser, desktop, width):
    app = next(a for a in json.loads((desktop / 'apps.json').read_bytes())['apps']
               if a['id'] == 'document-editor')
    root = desktop / 'apps/document-editor' / app['bundleSHA256']
    origin = 'https://document.invalid/'
    mobile = width < 720
    page = browser.new_page(viewport={'width':width, 'height':844}, is_mobile=mobile,
                            has_touch=mobile, service_workers='block')
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))

    def serve(route):
        name = route.request.url.removeprefix(origin)
        if name in ('', '?recovery'):
            return route.fulfill(body=HTML, content_type='text/html')
        if name in app['files']:
            assert sha256((root/name).read_bytes()).hexdigest() == app['files'][name]['sha256']
            return route.fulfill(path=root/name)
        errors.append(name)
        route.abort()

    def click(label):
        button = page.get_by_role('button',name=label,exact=True)
        button.tap() if mobile else button.click()

    page.route('**/*',serve)
    page.goto(origin)
    name = page.get_by_label('Document file path')
    status = page.locator('.app-status')
    editor = page.locator('.tiptap')
    expect(name).to_have_value('/Untitled.codidoc')
    expect(page.locator('.document-format-help')).to_contain_text('WordCraft')
    for ext in ('doc','DOCX'):
        name.fill('Morning.'+ext)
        click('Save')
        expect(status).to_contain_text('WordCraft')
        assert not page.evaluate('test.writes.length||test.questions.length')

    click('Open from My files')
    expect(editor.locator('h1')).to_have_text('Briefing')
    expect(editor.locator('strong')).to_have_text('Zürich')
    expect(name).to_have_value('/Notes/Shift.codidoc')
    assert page.evaluate('test.w.documentEditor.path') == '/Notes/Shift.DOC'
    for word in ('/Word.doc','/Word.docx'):
        page.evaluate('word=>test.selected=word',word)
        click('Open from My files')
        expect(status).to_contain_text('WordCraft')
        expect(editor.locator('strong')).to_have_text('Zürich')

    editor.click()
    page.keyboard.press('Control+End')
    page.keyboard.type(' edited')
    name.fill('Shift.doc')
    name.press('Control+s')
    expect(status).to_contain_text('WordCraft')
    name.fill('Shift.codidoc')
    click('Save As')
    expect(status).to_contain_text('cancelled')
    assert page.evaluate('test.w.documentEditor.dirty&&!test.writes.length&&test.questions.length===1')
    page.evaluate('test.accepted=true')
    click('Save As')
    expect(status).to_contain_text('Saved in this tab')
    assert page.evaluate('test.writes') == [['/Notes/Shift.codidoc',1]]
    assert page.evaluate('test.w.launchContext.path') == '/Notes/Shift.codidoc'
    original, copy = page.evaluate("""['/Notes/Shift.DOC','/Notes/Shift.codidoc'].map(
        p=>JSON.parse(new TextDecoder().decode(test.data.get(p))))""")
    assert copy['format'] == 'codi-document/1'
    assert ' edited' in json.dumps(copy) and ' edited' not in json.dumps(original)
    assert copy['document']['content'][1]['content'][0]['marks'][0]['type'] == 'bold'
    page.evaluate("test.selected='/Notes/Shift.codidoc'")
    click('Open from My files')
    expect(editor).to_contain_text(' edited')
    click('Preview PDF')
    expect(status).to_contain_text('PDF preview opened',timeout=20000)
    assert page.evaluate('test.preview') == ['/Notes/Shift.codidoc','%PDF-']
    click('Export PDF')
    expect(status).to_contain_text('/Notes/Shift.pdf',timeout=20000)
    assert page.evaluate("new TextDecoder().decode(test.data.get('/Notes/Shift.pdf').slice(0,5))") == '%PDF-'
    page.evaluate("test.savedPDF=test.data.get('/Notes/Shift.pdf');test.saveCount=test.writes.length")
    editor.click()
    page.keyboard.press('Control+End')
    page.keyboard.insert_text('航')
    click('Export PDF')
    expect(status).to_contain_text('航')
    expect(status).to_contain_text('U+822A')
    expect(status).to_contain_text('existing PDF is unchanged')
    assert page.evaluate("test.savedPDF===test.data.get('/Notes/Shift.pdf')&&test.saveCount===test.writes.length")

    page.goto(origin+'?recovery')
    expect(status).to_contain_text('valid Codi document')
    expect(name).to_have_value('/Untitled-recovery.codidoc')
    editor.click()
    page.keyboard.type('Recovery')
    click('Save')
    expect(status).to_contain_text('Saved in this tab')
    assert page.evaluate('test.writes') == [['/Untitled-recovery.codidoc',None]]
    assert page.evaluate("new TextDecoder().decode(test.data.get('/Untitled.codidoc'))") == '{"format":'
    assert not errors,errors
    print('PASS',width,app['bundleSHA256'])
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (1366,390):
            run(browser,Path(sys.argv[1]),width)
        browser.close()
