"""Exercise the assembled editor against a real, in-memory temporary workspace."""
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
import {createTemporaryFiles} from '/storage/temporary-files.mjs';
import {filePath} from '/storage/mirror.mjs';
const make=(tag,cls='',text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text});
const textButton=(label,onclick,cls)=>Object.assign(make('button',cls,label),{onclick});
const appInput=(label,v)=>{const x=make('input');x.value=v;x.setAttribute('aria-label',label);return x};
let view,controller;
window.start=async mode=>{
 controller?.abort();view?.dispose();view?.element.remove();
 controller=new AbortController();
 const {files,mirror}=createTemporaryFiles(()=>!controller.signal.aborted);
 const path='/Morning.codidoc',key=path.slice(1);
 const report=text=>JSON.stringify({format:'codi-document/1',document:{type:'doc',content:[
   {type:'paragraph',content:[{type:'text',text}]}]}});
 const original=await files.write(key,report('9 am'));
 const launch={version:1,storage:'temporary',owner:'fixture',path,
  sha256:original.sha256,acceptedRevision:original.acceptedRevision};
 if(mode==='legacy')delete launch.acceptedRevision;
 if(mode==='wrong-token')launch.acceptedRevision=crypto.randomUUID()+'.1';
 if(mode==='wrong-digest')launch.sha256='0'.repeat(64);
 const w={launchContext:launch};
 if(mode.startsWith('unbound')){
  delete launch.acceptedRevision;
  w.documentEditor={path,version:mode==='unbound'?original.sha256:null,loaded:true,dirty:true,edits:1};
 }
 const test=window.test={w,files,original,writes:[],questions:[],key,mirror};
 test.change=async kind=>{
  const old=await files.read(key);
  await files.rename(key,'Moved.codidoc',old.sha256,{previousRevision:old.acceptedRevision});
  if(kind==='missing')return;
  if(kind==='aba'){
   const moved=await files.read('Moved.codidoc');
   await files.rename('Moved.codidoc',key,moved.sha256,{previousRevision:moved.acceptedRevision});
  }else await files.write(key,kind==='different'?report('Other report'):old.data);
  test.replacement=await files.version(key);
 };
 test.read=async name=>new TextDecoder().decode((await files.read(name)).data);
 const context={path:filePath,storage:'temporary',valid:()=>true,files:{...mirror,
  write:async (target,data,version,options)=>{
   test.writes.push({target,version,previous:options?.previousRevision});
   if(test.race){test.race=false;await test.change('same');}
   return mirror.write(target,data,version,options);
  }
 }};
 view=mount({w,signal:controller.signal,
  storage:{mirrorFileContext:async()=>context,signedInSubject:()=> 'fixture'},
  ui:{make,textButton,appInput,confirm:async msg=>{test.questions.push(msg);return true}}});
 document.body.append(view.element);
};
</script>'''


def run(browser, desktop, storage, width):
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
        if not name:
            return route.fulfill(body=HTML, content_type='text/html')
        if name in app['files']:
            assert sha256((root/name).read_bytes()).hexdigest() == app['files'][name]['sha256']
            return route.fulfill(path=root/name)
        if name in {'storage/'+path for path in ('temporary-files.mjs','mirror.mjs','verified-content.mjs',
                                                 'opfs/core.mjs','opfs/shared.mjs','opfs/store.mjs')}:
            return route.fulfill(path=storage/name[8:],content_type='text/javascript')
        errors.append(name)
        route.abort()

    def click(label):
        button=page.get_by_role('button',name=label,exact=True)
        button.tap() if mobile else button.click()

    page.route('**/*',serve)
    page.goto(origin)
    page.wait_for_function('typeof window.start==="function"')
    name=page.get_by_label('Document file path')
    status=page.locator('.app-status')
    warning=page.locator('.document-file-warning')
    editor=page.locator('.tiptap')
    for mode in ('wrong-token','wrong-digest','normal','legacy','same','missing','different','aba','race','unbound','unbound-no-version'):
        page.evaluate('mode=>start(mode)', mode)
        if mode.startswith('wrong'):
            expect(status).to_contain_text('selected document changed')
            expect(editor).to_have_text('')
            click('Retry opening document')
            expect(status).to_contain_text('selected document changed')
            expect(editor).to_have_text('')
            assert not page.evaluate('test.writes.length')
            continue
        if not mode.startswith('unbound'):
            expect(editor).to_have_text('9 am')
            assert page.evaluate('test.w.documentEditor.acceptedRevision===test.original.acceptedRevision')
        editor.click()
        page.keyboard.press('Control+a')
        page.keyboard.type('10 am')
        if mode in ('normal','legacy'):
            for number in (1,2):
                if number==2:
                    editor.click()
                    page.keyboard.press('Control+End')
                    page.keyboard.type(' latest')
                click('Save')
                expect(status).to_contain_text('Saved in this tab')
                assert page.evaluate("""async n=>{
                  const current=await test.files.version(test.key),binding=test.w.launchContext;
                  return !test.w.documentEditor.dirty&&binding.storage==='temporary'&&
                    binding.sha256===current.sha256&&binding.acceptedRevision===current.acceptedRevision&&
                    test.w.documentEditor.acceptedRevision===current.acceptedRevision&&
                    test.writes[n-1].previous.endsWith('.'+n);
                }""",number)
            assert '10 am latest' in page.evaluate('test.read(test.key)')
            continue
        if mode=='race':
            page.evaluate('test.race=true')
            click('Save')
        else:
            if not mode.startswith('unbound'):
                page.evaluate('mode=>test.change(mode)',mode)
            expect(warning).to_contain_text('Save As')
            if mode=='same':
                editor.press('Control+s')
            else:
                click('Save As')
        expect(status).to_contain_text('edits are still open')
        expect(status).not_to_contain_text('Save As')
        expect(warning).not_to_contain_text('edits are still open')
        expect(editor).to_have_text('10 am')
        expect(warning).to_contain_text('Save As')
        assert page.evaluate('test.w.documentEditor.dirty&&!test.questions.length')
        assert page.evaluate('test.writes.length') == int(mode=='race')
        if mode=='missing':
            assert page.evaluate("async()=>!(await test.files.list()).entries.some(e=>e.name===test.key)")
        elif mode.startswith('unbound'):
            assert not page.evaluate('test.w.documentEditor.acceptedRevision')
        else:
            assert page.evaluate('async()=>test.replacement.acceptedRevision===(await test.files.version(test.key)).acceptedRevision')
        if mode!='aba' and not mode.startswith('unbound'):
            assert '9 am' in page.evaluate("test.read('Moved.codidoc')")
        name.fill('Recovered')
        click('Save As')
        expect(status).to_contain_text('Saved in this tab')
        assert '10 am' in page.evaluate("test.read('Recovered.codidoc')")
        expect(warning).to_be_hidden()
        assert not page.evaluate('test.w.documentEditor.dirty')
    assert not errors,errors
    print('PASS',width,app['bundleSHA256'],'guest conditional saves, recovery and stale targets')
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        for width in (1366,390):
            run(browser,Path(sys.argv[1]),Path(sys.argv[2]),width)
        browser.close()
