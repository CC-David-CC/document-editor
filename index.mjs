import {importText} from './text-import.mjs';
import {createDocumentLifecycle} from './lifecycle.mjs';
import {Editor,Node,mergeAttributes} from '@tiptap/core';
import {EditorState} from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import {TableKit} from '@tiptap/extension-table';
import {isAnimatedImage} from './animation.mjs';
import {validateTable} from './table-validation.mjs';
import './document-editor.css';
import {DEFAULT_REPORT_NAME,FORMAT,REPORT_EXTENSION,readReport,reportPath} from './report-format.mjs';
import {changedReport,matchesReport,reportContext,selectedReport,writeReportFile} from './report-revision.mjs';
const MAX_IMAGE=4*1024*1024;

const safeImage=src=>/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/i.test(src||'');
function clipboardImageProblem(html){
 if(!html||!/<img\b/i.test(html))return null;
 const doc=new DOMParser().parseFromString(html,'text/html');
 for(const img of doc.querySelectorAll('img')){
  const src=img.getAttribute('src');
  if(!safeImage(src))return 'Pasted image cannot be embedded. Upload it to My files and use Image. Nothing was pasted.';
  const encoded=src.slice(src.indexOf(',')+1);
  if(encoded.length>Math.ceil(MAX_IMAGE/3)*4+4)return 'Pasted image is too large for reports. Nothing was pasted.';
  try{
   const raw=atob(encoded),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
   if(bytes.length>MAX_IMAGE)return 'Pasted image is too large for reports. Nothing was pasted.';
   if(!imageMatchesType(bytes,/^data:image\/png;/i.test(src)?'image/png':'image/jpeg'))return 'Pasted image could not be read. Nothing was pasted.';
   if(isAnimatedImage(bytes))return 'Pasted PNG is animated or too large for reports. Nothing was pasted.';
  }catch{return 'Pasted image could not be read. Nothing was pasted.';}
 }
 return null;
}
const ReportImage=Image.extend({parseHTML(){return [{tag:'img[src]',getAttrs:node=>safeImage(node.getAttribute('src'))?null:false}];}});
const PageBreak=Node.create({name:'pageBreak',group:'block',atom:true,parseHTML(){return [{tag:'hr[data-page-break]'}];},renderHTML({HTMLAttributes}){return ['hr',mergeAttributes(HTMLAttributes,{'data-page-break':'','aria-label':'Page break'})];}});
function validLink(value){try{return ['https:','http:','mailto:'].includes(new URL(value).protocol);}catch{return false;}}
function validateTree(tree){let count=0;const visit=node=>{if(!node||typeof node!=='object'||++count>100000)throw Error('Invalid document.');if(node.type==='table')validateTable(node);if(node.type==='image'&&!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/i.test(node.attrs?.src||''))throw Error('Document contains an unsupported image.');for(const mark of node.marks||[])if(mark.type==='link'&&!validLink(mark.attrs?.href))throw Error('Document contains an unsupported link.');for(const child of node.content||[])visit(child);};visit(tree);}
function dataURL(data,mime){let raw='';for(let i=0;i<data.length;i+=8192)raw+=String.fromCharCode(...data.subarray(i,i+8192));return 'data:'+mime+';base64,'+btoa(raw);}
function imageMatchesType(data,mime){
 if(mime==='image/png')return data.length>=8&&[137,80,78,71,13,10,26,10].every((byte,i)=>data[i]===byte);
 if(mime==='image/jpeg')return data.length>=3&&data[0]===255&&data[1]===216&&data[2]===255;
 if(mime==='image/webp')return data.length>=12&&[82,73,70,70].every((byte,i)=>data[i]===byte)&&[87,69,66,80].every((byte,i)=>data[i+8]===byte);
 return false;
}
async function reportImage(data,mime){if(!imageMatchesType(data,mime))throw Error('Image content does not match its file extension. Choose a matching PNG, JPEG or WebP.');if(isAnimatedImage(data))throw Error('Animated images are not supported in reports. The source image is unchanged.');const src=dataURL(data,mime),img=new window.Image();img.src=src;try{await img.decode();}catch{throw Error('Image could not be decoded.');}if(img.naturalWidth*img.naturalHeight>20000000)throw Error('Images are limited to 20 megapixels.');if(mime!=='image/webp')return src;const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;canvas.getContext('2d').drawImage(img,0,0);const png=canvas.toDataURL('image/png');if(png.length>MAX_IMAGE*4/3+64)throw Error('Converted image is too large for a report.');return png;}
export function mount(host){
 const {w,desktop}=host,{make,textButton,appInput}=host.ui,{mirrorFileContext,signedInSubject}=host.storage,launch=w.launchContext,owner=launch?.owner||signedInSubject();
 const state=w.documentEditor??={path:launch?.path||'/'+DEFAULT_REPORT_NAME,version:null,dirty:false,loaded:!launch,edits:0};if(owner)w.ownerSub=owner;
 // A restored dirty buffer may predate revision tracking. An explicit
 // reopen or a successful Save As is the only way to establish its binding.
 let unboundPath=state.loaded&&state.dirty&&!state.version&&launch?.path===state.path?state.path:null;
 const body=make('div','window-content document-editor-content'),bar=make('div','document-filebar'),toolbar=make('div','document-toolbar'),surface=make('div','document-surface'),status=make('div','app-status'),warning=make('div','document-file-warning'),path=appInput('Document file path',state.path);
  status.setAttribute('role', 'status');

 const editorArea=make('div','document-editable');surface.append(editorArea);let commandRevision=0,busy=false,opening=false,choosingFolder=false,unsubscribe=()=>{},disposed=false,quiesced=false,priorInert=false,priorEditable=true,extraPending=0,documentSerial=0,checkSerial=0,retryPath=null,syncingVersion=null;
 const controls=new Map();let group;
 const groupFor=title=>{group=make('div','document-tool-group');const buttons=make('div','document-tool-buttons'),caption=make('span','document-tool-caption',title);group.append(buttons,caption);toolbar.append(group);return buttons;};
 const icons={Paragraph:'M4 4h14M4 8h14M4 12h10M4 16h14',Heading:'M5 4v12M15 4v12M5 10h10',Title:'M3 4h14M10 4v12',Subheading:'M4 5v10M12 5v10M4 10h8M15 13h3',Bold:'M7 3h5a3 3 0 0 1 0 6H7z M7 9h6a3.5 3.5 0 0 1 0 7H7z',Italic:'M11 3h6M4 17h6M13 3 8 17',Underline:'M5 3v7a5 5 0 0 0 10 0V3M4 17h12',Strikethrough:'M4 10h12M14 5c-1-2-7-3-8 1-1 2 1 3 4 3M6 14c2 3 8 3 8 0',Bullets:'M3 5h1M7 5h11M3 10h1M7 10h11M3 15h1M7 15h11','Numbered list':'M2 4h2v3M2 10h2l-2 3h2M7 5h11M7 11h11M7 16h11',Link:'M8 12 12 8M7 14H5a3 3 0 0 1 0-6h3M12 6h3a3 3 0 0 1 0 6h-3',Table:'M3 4h14v12H3zM3 8h14M8 4v12M13 4v12','Add row':'M3 4h14v9H3zM3 8h14M10 14v4M8 16h4','Add column':'M3 4h11v12H3zM8 4v12M16 8v5M14 10h4','Delete table':'M3 4h14v12H3zM3 8h14M8 4v12M12 11l4 4M16 11l-4 4',Image:'M3 4h14v12H3zM4 14l4-4 3 3 2-2 3 3M13 7h.1','Page break':'M4 3h12v5H4zM4 12h12v5H4zM2 10h16',Undo:'M8 5 4 9l4 4M4 9h8a4 4 0 0 1 4 4',Redo:'M12 5l4 4-4 4M16 9H8a4 4 0 0 0-4 4'};
 const iconFor=name=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),shape=document.createElementNS('http://www.w3.org/2000/svg','path');svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('aria-hidden','true');shape.setAttribute('d',icons[name]);svg.append(shape);return svg;};
 const updateControls=()=>{for(const [name,active] of [['Paragraph',editor.isActive('paragraph')],['Title',editor.isActive('heading',{level:1})],['Heading',editor.isActive('heading',{level:2})],['Subheading',editor.isActive('heading',{level:3})],['Bold',editor.isActive('bold')],['Italic',editor.isActive('italic')],['Underline',editor.isActive('underline')],['Strikethrough',editor.isActive('strike')],['Bullets',editor.isActive('bulletList')],['Numbered list',editor.isActive('orderedList')]])controls.get(name)?.setAttribute('aria-pressed',String(active));
  for(const [name,enabled] of [['Undo',editor.can().undo()],['Redo',editor.can().redo()],
    ['Add row',editor.can().addRowAfter()],['Add column',editor.can().addColumnAfter()],
    ['Delete table',editor.can().deleteTable()]]){
   const button=controls.get(name);
   if(button)button.disabled=!enabled;
  }
  editorArea.classList.toggle('document-empty',editor.isEmpty);
 };
 warning.setAttribute('role','status');warning.setAttribute('aria-live','polite');const warn=text=>{if(!disposed){warning.textContent=text;warning.hidden=!text;}};warn('');
 const valid=()=>!disposed&&!quiesced&&!host.signal.aborted&&body.isConnected&&owner===signedInSubject();const tell=text=>{
      if(disposed)return;
      syncingVersion=null;
      status.textContent=text;
    };
 let lifecycle;function pendingFileOperation(){const wasDirty=state.dirty,revision=state.edits;let committed=false;state.dirty=true;lifecycle?.changed();return {committed(){committed=true;},finish(){if(!committed&&state.edits===revision)state.dirty=wasDirty;lifecycle?.changed();}};}
 const editor=new Editor({element:editorArea,extensions:[StarterKit.configure({heading:{levels:[1,2,3]},trailingNode:false,blockquote:false,code:false,codeBlock:false,horizontalRule:false,link:{openOnClick:false,autolink:false,linkOnPaste:false}}),ReportImage.configure({allowBase64:true}),TableKit.configure({table:{resizable:false}}),PageBreak],content:'',editorProps:{attributes:{'aria-label':'Report document','aria-multiline':'true','role':'textbox','spellcheck':'true'},handlePaste(_view,event){const clip=event.clipboardData,html=clip?.getData('text/html')||'',problem=clipboardImageProblem(html);if(problem){tell(problem);return true;}const images=Array.from(clip?.files||[]).filter(file=>file.type.startsWith('image/'));if(images.length&&!/<img\b/i.test(html)){if(images.length!==1||html||clip.getData('text/plain')){tell('This clipboard contains an image and other content. Paste them separately; nothing was pasted.');return true;}captureFocusedTextSelection();void pasteImageFile(images[0]);return true;}return false;}},onUpdate(){if(!state.loaded)return;state.dirty=true;state.edits++;commandRevision++;lifecycle?.changed();tell(state.attention?'Unsaved changes. The saved document needs attention in Files.':'Unsaved changes.');},onSelectionUpdate(){updateControls();},onTransaction(){queueMicrotask(()=>{if(!disposed)updateControls();});}});
 lifecycle=createDocumentLifecycle({readState:()=>({dirty:!!state.dirty,pending:busy||opening||choosingFolder||extraPending>0||!state.loaded,quiesced}),pause:()=>{priorInert=body.inert;priorEditable=editor.isEditable;quiesced=true;body.inert=true;try{editor.setEditable(false,false);}catch(error){quiesced=false;body.inert=priorInert;throw error;}},resume:()=>{quiesced=false;body.inert=priorInert;editor.setEditable(priorEditable,false);}});
 function trackedAction(action){extraPending++;lifecycle.changed();let result;try{result=action();}catch(error){extraPending--;lifecycle.changed();throw error;}if(result&&typeof result.then==='function')return Promise.resolve(result).finally(()=>{extraPending--;lifecycle.changed();});extraPending--;lifecycle.changed();return result;}
 // A fast toolbar click can precede ProseMirror's asynchronous DOM selection
 // observer. Capture the focused text caret before the picker steals focus;
 // leave non-text selections and selection outside this editor untouched.
 function captureFocusedTextSelection(){const view=editor.view,selection=window.getSelection();if(!view.hasFocus()||!selection||selection.rangeCount!==1||selection.anchorNode?.nodeType!==3||selection.focusNode?.nodeType!==3||!view.dom.contains(selection.anchorNode)||!view.dom.contains(selection.focusNode))return;try{const anchor=view.posAtDOM(selection.anchorNode,selection.anchorOffset),head=view.posAtDOM(selection.focusNode,selection.focusOffset),from=Math.min(anchor,head),to=Math.max(anchor,head);if(editor.state.selection.from!==from||editor.state.selection.to!==to)editor.commands.setTextSelection({from,to});}catch{ /* Leave the editor selection unchanged if the DOM was replaced. */ }}
 async function pasteImageFile(file){extraPending++;lifecycle.changed();const revision=state.edits,documentId=documentSerial,{from,to}=editor.state.selection;try{if(!valid())return;if(busy||!state.loaded){tell('Wait for the document to finish loading or saving, then paste the image again.');return;}if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Paste a PNG, JPEG or WebP image.');if(file.size>MAX_IMAGE)throw Error('Images in reports are limited to 4 MiB.');const data=new Uint8Array(await file.arrayBuffer()),src=await reportImage(data,file.type);if(!valid())return;captureFocusedTextSelection();if(documentSerial!==documentId||state.edits!==revision||editor.state.selection.from!==from||editor.state.selection.to!==to)throw Error('The report or insertion point changed while the image was loading. Paste it again.');editor.chain().focus().insertContent([{type:'image',attrs:{src,alt:'Pasted image'}},{type:'paragraph'}]).run();}catch(error){if(valid())tell(error.message);}finally{extraPending--;lifecycle.changed();}}
 const add=(label,action)=>{const b=textButton(label,()=>{if(!busy&&valid()&&state.loaded)void Promise.resolve(trackedAction(action)).catch(error=>{if(valid())tell(error.message);});});b.prepend(iconFor(label));b.title=label;b.setAttribute('aria-label',label);
  if(['Bold','Italic','Underline','Undo','Redo'].includes(label))b.classList.add('document-quick');
  b.addEventListener('pointerdown',captureFocusedTextSelection);group.querySelector('.document-tool-buttons').append(b);controls.set(label,b);return b;};
 groupFor('Styles');add('Paragraph',()=>editor.chain().focus().setParagraph().run());add('Title',()=>editor.chain().focus().toggleHeading({level:1}).run());add('Heading',()=>editor.chain().focus().toggleHeading({level:2}).run());add('Subheading',()=>editor.chain().focus().toggleHeading({level:3}).run());groupFor('Text');add('Bold',()=>editor.chain().focus().toggleBold().run());add('Italic',()=>editor.chain().focus().toggleItalic().run());add('Underline',()=>editor.chain().focus().toggleUnderline().run());add('Strikethrough',()=>editor.chain().focus().toggleStrike().run());groupFor('Lists');add('Bullets',()=>editor.chain().focus().toggleBulletList().run());add('Numbered list',()=>editor.chain().focus().toggleOrderedList().run());
 groupFor('Insert');add('Link',async()=>{const revision=state.edits,documentId=documentSerial,{from,to}=editor.state.selection;const value=await host.ui.prompt('Enter a link (https, http or mailto):',{title:'Insert link',confirmLabel:'Insert',signal:host.signal});if(value===null||!valid())return;if(!validLink(value)){tell('Enter a valid http, https, or mailto link.');return;}if(documentSerial!==documentId||state.edits!==revision||editor.state.selection.from!==from||editor.state.selection.to!==to){tell('The report or selection changed. Choose the link again.');return;}editor.chain().focus().extendMarkRange('link').setLink({href:value}).run();});
 groupFor('Table');add('Table',()=>editor.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run());add('Add row',()=>editor.chain().focus().addRowAfter().run());add('Add column',()=>editor.chain().focus().addColumnAfter().run());add('Delete table',()=>editor.chain().focus().deleteTable().run());
 groupFor('Insert');const imageButton=add('Image',async()=>{captureFocusedTextSelection();const revision=state.edits,documentId=documentSerial,{from,to}=editor.state.selection;try{const selected=await host.storage.pickFile({extensions:['.png','.jpg','.jpeg','.webp'],signal:host.signal});if(!selected||!valid())return;const c=await mirrorFileContext(),p=c.path(selected),mime=/\.png$/i.test(p)?'image/png':/\.jpe?g$/i.test(p)?'image/jpeg':/\.webp$/i.test(p)?'image/webp':null;if(!mime)throw Error('Choose a PNG, JPEG or WebP image.');const image=await c.files.read(p);if(!valid()||!c.valid())return;if(image.status==='conflict')throw Error('Resolve the image conflict in Files first.');if(image.data.length>MAX_IMAGE)throw Error('Images in reports are limited to 4 MiB.');const src=await reportImage(image.data,mime);if(!valid()||!c.valid())return;captureFocusedTextSelection();if(documentSerial!==documentId||state.edits!==revision||editor.state.selection.from!==from||editor.state.selection.to!==to)throw Error('The report or insertion point changed while the image was loading. Choose the image again.');editor.chain().focus().insertContent([{type:'image',attrs:{src,alt:p.split('/').pop()}},{type:'paragraph'}]).run();}catch(e){tell(e.message);}});
 add('Page break',()=>editor.chain().focus().insertContent([{type:'pageBreak'},{type:'paragraph'}]).run());groupFor('History');add('Undo',()=>editor.chain().focus().undo().run());add('Redo',()=>editor.chain().focus().redo().run());
 const more=textButton('More',()=>{
  const expanded=toolbar.classList.toggle('document-expanded');
  more.setAttribute('aria-expanded',String(expanded));
  more.textContent=expanded?'Less':'More';
  toolbar.scrollTop=0;
 },'document-more');
 more.setAttribute('aria-label','More formatting tools');
 more.setAttribute('aria-expanded','false');
 more.addEventListener('pointerdown',captureFocusedTextSelection);
 toolbar.append(more);
 toolbar.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!toolbar.classList.contains('document-expanded'))return;
  event.stopPropagation();
  event.preventDefault();
  more.click();
  more.focus();
 });
 async function load(target=state.path,selection){if(busy||!valid())return;busy=true;checkSerial++;lifecycle.changed();editor.setEditable(false,false);let fileRead=false;try{const c=await mirrorFileContext(),p=c.path(target),r=await c.files.read(p);if(!valid()||!c.valid())return;if(!selectedReport(selection,r))throw Error('The selected document changed. Choose it again from Files.');fileRead=true;
      const importing=/\.txt$/i.test(p);
      const destination=importing?c.path(p.replace(/\.txt$/i,'.codidoc')):p;
      let document,saveAs;
      if(importing){
        if(r.status==='conflict')throw Error('Resolve the text file conflict in Files before importing.');
        document=importText(r.data);
      }else{
        ({document,saveAs}=readReport(p,r.data));
      }
      validateTree(document);
      const parsed=editor.schema.nodeFromJSON(document);
      parsed.check();
      editor.view.updateState(EditorState.create({schema:editor.schema,doc:parsed,plugins:editor.state.plugins}));
      updateControls();
      documentSerial++;
      commandRevision++;
      retryPath=null;
      retryButton.hidden=true;
      w.launchContext=importing?null:reportContext(c,p,owner,r);
      // Retain the legacy source for version checks until Save As succeeds.
      unboundPath=null;
      state.path=destination;
      path.value=saveAs||destination;
      setSaveLabel(!!saveAs);
      state.version=importing?null:r.version;
      state.acceptedRevision=importing?null:r.acceptedRevision;
      state.loaded=true;
      state.dirty=importing;
      state.attention=r.status==='conflict';
      warn(state.attention?'This file has conflicting copies. Resolve them in Files.':'');
      w.title=destination.split('/').pop()+' — Document Editor';
      tell(saveAs?'Legacy Codi report. Save As creates a .codidoc copy and keeps the original .doc.':
        importing?'Text imported. Save a new report to keep your edits.':
        state.attention?'This file has conflicting copies. Resolve them in Files.':'Ready.');
     }catch(e){if(valid()&&!state.loaded){state.path=target==='/'+DEFAULT_REPORT_NAME?'/Untitled-recovery.codidoc':'/'+DEFAULT_REPORT_NAME;state.version=null;state.acceptedRevision=null;state.loaded=true;state.dirty=false;state.attention=false;path.value=state.path;if(!fileRead&&launch?.path===target){retryPath=target;retryButton.hidden=false;}else w.launchContext=null;w.title=state.path.split('/').pop()+' — Document Editor';warn('');tell('Could not open document: '+e.message+(retryPath?' Retry opening it, or work in the separate blank document.':' A new blank document is ready.'));}else tell('Could not open document: '+e.message);}finally{busy=false;lifecycle.changed();if(valid()&&state.loaded){editor.setEditable(true,false);if(state.version)void mirrorFileContext().then(checkFile).catch(()=>{});}}}
 const savedConflict='Saved on this device. Enter a new filename and save to keep both versions.';
 function reportSave(storage,result){
    if(result.status==='conflict'){
      tell(state.dirty?'Earlier edits were saved on this device. Enter a new filename to save the current edits separately.':savedConflict);
    }else if(state.dirty){
      tell('Saved earlier edits; newer changes are unsaved.');
    }else if(storage==='temporary'){
      tell('Saved in this tab.');
    }else if(result.status==='synced'){
      tell('Saved to your account.');
    }else{
      tell('Saved on this device; syncing with server…');
      syncingVersion=result.version;
    }
  }
 async function save(){
  if(choosingFolder){tell('Finish choosing a folder before saving.');return;}
  if(busy||opening||!valid()||!state.loaded)return;
  busy=true;checkSerial++;lifecycle.changed();
  const guard=pendingFileOperation(),change=state.edits,target=path.value,current=state.path;
  let savedContext=null;
  try{
   const snapshot=editor.getJSON(),c=await mirrorFileContext(),p=reportPath(c,target,current);
   if(!valid()||!c.valid())return;
   validateTree(snapshot);
   if(p===unboundPath)throw Error(changedReport);
   const same=p===state.path&&!!state.version;
   let existing=null;
   try{existing=await c.files.stat(p);}
   catch(e){if(e.message!=='File not found.')throw e;}
   if(!valid()||!c.valid())return;
   if(same&&(!existing||!matchesReport(c,state,existing)))throw Error(changedReport);
   if(existing?.status==='conflict')throw Error('That filename has conflicting copies. Enter a new filename and save a separate copy.');
   if(existing&&!same&&!await host.ui.confirm('Replace the existing document '+p+'?',{
    title:'Replace document',confirmLabel:'Replace',danger:true,signal:host.signal
   })){tell('Save cancelled. Your edits are still open.');return;}
   if(!valid()||!c.valid())return;
   const bytes=new TextEncoder().encode(JSON.stringify({format:FORMAT,document:snapshot}));
   // Never refresh a saved binding from stat. Only a deliberate replacement
   // uses the destination identity presented for confirmation.
   const r=await writeReportFile(c,p,bytes,same?state:existing,host.signal);
   if(!valid()||!c.valid())return;
   retryPath=null;retryButton.hidden=true;
   w.launchContext=reportContext(c,p,owner,r);
   if(state.path!==p)commandRevision++;
   unboundPath=null;
   state.path=p;state.version=r.version;state.acceptedRevision=r.acceptedRevision;
   state.dirty=state.edits!==change;guard.committed();state.attention=r.status==='conflict';
   setSaveLabel(state.attention);
   warn(state.attention?'This file has conflicting copies. Resolve them in Files.':'');
   savedContext=c;
   if(path.value===target)path.value=p;
   w.title=p.split('/').pop()+' — Document Editor';
   reportSave(c.storage,r);
  }catch(e){
   if(valid()){
    if(e.message===changedReport){
     state.attention=true;setSaveLabel(true);warn(changedReport);
     tell('Not saved. Your edits are still open.');
    }else tell(e.message);
   }
  }
  finally{
   guard.finish();busy=false;lifecycle.changed();
   if(valid()&&state.version)void (savedContext?Promise.resolve(savedContext):mirrorFileContext()).then(checkFile).catch(()=>{});
  }
 }
 async function pdf(previewOnly){if(choosingFolder){tell('Finish choosing a folder first.');return;}if(busy||opening||!valid()||!state.loaded)return;busy=true;checkSerial++;lifecycle.changed();const guard=previewOnly?null:pendingFileOperation(),button=previewOnly?'Preparing preview…':'Creating PDF…',target=path.value,current=state.path,change=state.edits;tell(button);try{const snapshot=editor.getJSON();validateTree(snapshot);const module=await import('./pdf-export.mjs'),bytes=await module.makePdf(snapshot);if(!valid())return;if(previewOnly){desktop.openPdfPreview(owner,bytes,target);if(valid())tell(state.edits===change?'PDF preview opened in PDF Viewer.':'PDF preview shows earlier edits; newer changes are not included.');}else{const c=await mirrorFileContext();const destination=c.path(reportPath(c,target,current).replace(REPORT_EXTENSION,'.pdf'));let previous=null;try{const existing=await c.files.stat(destination);if(existing.status==='conflict')throw Error('Resolve the existing PDF conflict in Files first.');if(!await host.ui.confirm('Replace the existing PDF '+destination+'?',{title:'Replace PDF',confirmLabel:'Replace',danger:true,signal:host.signal})){tell('PDF export cancelled.');return;}previous=existing;}catch(e){if(e.message!=='File not found.')throw e;}if(!valid()||!c.valid())return;const result=await writeReportFile(c,destination,bytes,previous,host.signal);if(valid()&&c.valid())tell(result.status==='conflict'?'PDF saved on this device, but the server has a conflicting copy. Resolve it in Files: '+destination:state.edits===change?(c.storage==='temporary'?'PDF saved in this tab: ':'PDF saved on this device; syncing with server: ')+destination:'Saved a PDF of earlier edits; newer changes are not included: '+destination);}}catch(e){tell(e.message);}finally{guard?.finish();busy=false;lifecycle.changed();if(valid()&&state.version)void mirrorFileContext().then(checkFile).catch(()=>{});}}
 const saveButton=textButton('Save',save,'document-save');
 function setSaveLabel(migrating){
  const label=migrating?'Save As':'Save';
  saveButton.textContent=saveButton.dataset.compact=saveButton.title=label;
  saveButton.setAttribute('aria-label',label);
 }
 const fileIdentity=make('div','document-file-identity'),fileIcon=make('span','document-file-icon','▤'),fileFields=make('div','document-file-fields'),fileLabel=make('span','document-file-label','Report filename (.codidoc)');fileFields.append(fileLabel,path,make('span','document-format-help','Use WordCraft for .docx files. Export PDF to share.'));fileIdentity.append(fileIcon,fileFields);const fileActions=make('div','document-file-actions');fileActions.append(textButton('Open from My files',async()=>{if(busy||opening||choosingFolder||!valid())return;opening=true;lifecycle.changed();try{const initial=state.edits,doc=documentSerial;if(state.dirty&&!await host.ui.confirm('Discard unsaved edits and open another file?',{title:'Unsaved changes',confirmLabel:'Discard changes',cancelLabel:'Keep editing',danger:true,signal:host.signal}))return;if(!valid())return;if(state.edits!==initial||documentSerial!==doc){tell('The report changed while confirming. Choose Open again.');return;}const selected=await host.storage.pickFile({extensions:['.doc','.codidoc','.txt'],signal:host.signal});if(!selected||!valid())return;if(documentSerial!==doc){tell('The report changed while choosing a file. Choose Open again.');return;}if(state.edits!==initial){const beforeConfirmation=state.edits;if(!await host.ui.confirm('Discard edits made while choosing a file?',{title:'Unsaved changes',confirmLabel:'Discard changes',cancelLabel:'Keep editing',danger:true,signal:host.signal}))return;if(!valid())return;if(state.edits!==beforeConfirmation||documentSerial!==doc){tell('The report changed while confirming. Choose Open again.');return;}}await load(selected);}catch(e){if(valid())tell('Could not choose a document: '+e.message);}finally{opening=false;lifecycle.changed();}}),textButton('Choose save folder',async()=>{if(busy||opening||choosingFolder||!valid()||!state.loaded||typeof host.storage.pickFolder!=='function')return;choosingFolder=true;lifecycle.changed();const target=path.value,priorPath=state.path,priorVersion=state.version,doc=documentSerial;try{const folder=await host.storage.pickFolder({signal:host.signal});if(folder===null||!valid())return;const c=await mirrorFileContext();if(!valid()||!c.valid())return;if(busy||opening||path.value!==target||state.path!==priorPath||state.version!==priorVersion||documentSerial!==doc){tell('The destination changed while choosing a folder. Choose it again.');return;}const name=target.trim().split('/').filter(Boolean).pop()||DEFAULT_REPORT_NAME;path.value=c.path((folder==='/'?'':folder)+'/'+c.name(name));}catch(e){if(valid())tell('Could not choose folder: '+e.message);}finally{choosingFolder=false;lifecycle.changed();}}),saveButton,textButton('Preview PDF',()=>pdf(true)),textButton('Export PDF',()=>pdf(false)));const compact=['Open','Folder','Save','Preview','Export PDF'];
 for(const [i,button] of Array.from(fileActions.children).entries()){
  button.dataset.compact=compact[i];
  button.title=i===0?'Open a .codidoc or legacy Codi .doc report, or import a UTF-8 text file':button.textContent;
  button.setAttribute('aria-label',button.textContent);
 }
 bar.append(fileIdentity,fileActions);toolbar.setAttribute('role','toolbar');toolbar.setAttribute('aria-label','Document formatting');updateControls();
 const retryButton=textButton('Retry opening document',async()=>{if(busy||opening||choosingFolder||!valid()||!retryPath)return;opening=true;lifecycle.changed();const target=retryPath,revision=state.edits,doc=documentSerial;try{if(state.dirty&&!await host.ui.confirm('Discard unsaved edits and retry opening the original document?',{title:'Unsaved changes',confirmLabel:'Discard changes',cancelLabel:'Keep editing',danger:true,signal:host.signal}))return;if(!valid())return;if(state.edits!==revision||documentSerial!==doc||retryPath!==target){tell('The report changed while confirming. Try again.');return;}await load(target,launch);}finally{opening=false;lifecycle.changed();}});retryButton.hidden=true;fileActions.append(retryButton);
 body.append(bar,toolbar,surface,warning,status);body.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();save();}});
 // Window IDs and filenames survive an in-place Open, even A -> B -> A.
 // Invalidate at the start of the transition, before file I/O or a picker.
 let commandDocument=null;
 const invalidateDocument=()=>{
  const prior=commandDocument;
  commandDocument=null;
  prior?.abort();
 };
 if(host.commands?.bindDocument){
  const readyDocument=()=>valid()&&state.loaded&&!busy&&!opening&&!choosingFolder&&!retryPath;
  const unsubscribeBinding=lifecycle.subscribe(()=>{
   if(!readyDocument())invalidateDocument();
  });
  const unbind=host.commands.bindDocument(()=>{
   if(!readyDocument())return null;
   commandDocument??=new AbortController();
   return commandDocument.signal;
  });
  host.onDispose(()=>{unsubscribeBinding();unbind();invalidateDocument();});
 }
 if(host.commands){
  const ready=()=>{if(!valid()||busy||opening||choosingFolder||!state.loaded||retryPath)throw Error('The document is not ready.');};
  const argsFor=(args,keys)=>{if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!keys.includes(k)))throw Error('Invalid command arguments.');};
  const inspect=host.commands.register({id:'inspect',description:'Inspect bounded plain text from the current rich-text document.',parameters:{type:'object',properties:{limit:{type:'integer',minimum:1,maximum:32768}},additionalProperties:false}},args=>{ready();argsFor(args,['limit']);const limit=args.limit??8192;if(!Number.isSafeInteger(limit)||limit<1||limit>32768)throw Error('Invalid text limit.');const text=editor.getText({blockSeparator:'\n'});let result=text.slice(0,limit),truncated=text.length>limit;if(/[\uD800-\uDBFF]$/.test(result)){result=result.slice(0,-1);truncated=true;}return {path:state.path,revision:commandRevision,dirty:state.dirty,text:result,truncated,note:'Plain text omits images and formatting.'};});host.onDispose(inspect);
  const append=host.commands.register({id:'append-paragraph',description:'Append a plain-text paragraph without replacing the existing rich document.',parameters:{type:'object',required:['revision','text'],properties:{revision:{type:'integer',minimum:0},text:{type:'string',minLength:1,maxLength:4096}},additionalProperties:false}},args=>{ready();argsFor(args,['revision','text']);if(!Number.isSafeInteger(args.revision)||args.revision!==commandRevision)throw Error('The document changed. Inspect it again.');if(editor.isFocused)throw Error('Finish editing the document first.');if(typeof args.text!=='string'||!args.text.length||args.text.length>4096||/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(args.text))throw Error('Provide valid text of at most 4096 characters.');const added=editor.commands.insertContentAt(editor.state.doc.content.size,{type:'paragraph',content:[{type:'text',text:args.text}]});if(!added)throw Error('Could not append a paragraph.');return {path:state.path,revision:commandRevision,dirty:state.dirty};});host.onDispose(append);
 }
 if(!state.loaded){editor.setEditable(false,false);queueMicrotask(()=>load(launch?.path,launch));}else tell('Start typing or open a report or .txt file.');
 async function checkFile(c){
  if(!valid()||!c.valid()||busy)return;
  if(unboundPath){state.attention=true;setSaveLabel(true);warn(changedReport);return;}
  if(!state.version)return;
  const id=++checkSerial,prior=state.version,target=state.path;try{const r=await c.files.stat(target);if(!valid()||!c.valid()||busy||id!==checkSerial||prior!==state.version||target!==state.path)return;const changed=!matchesReport(c,state,r);
    state.attention=changed||r.status==='conflict';
    setSaveLabel(state.attention||/\.doc$/i.test(target));
    if(syncingVersion===prior){
      if(r.status==='conflict')tell(savedConflict);
      else if(!changed&&r.status==='synced')tell('Saved to your account.');
    }
    warn(r.status==='conflict'?'The saved document has conflicting copies.':changed?changedReport:'');}catch{if(valid()&&c.valid()&&!busy&&id===checkSerial&&prior===state.version&&target===state.path){state.attention=true;setSaveLabel(true);warn('The saved report is unavailable. Enter a different filename and choose Save As.');}}}
 queueMicrotask(async()=>{try{const c=await mirrorFileContext();if(!valid()||!c.valid())return;fileLabel.textContent=c.storage==='temporary'?'Report name (.codidoc) · This tab only':'Report name (.codidoc) · My files';
  unsubscribe=c.files.subscribe(()=>checkFile(c));await checkFile(c);}catch(e){tell(e.message);}});
 return {element:body,lifecycle:Object.freeze({snapshot:lifecycle.snapshot,subscribe:lifecycle.subscribe,quiesce:lifecycle.quiesce}),dispose(){if(disposed)return;disposed=true;invalidateDocument();lifecycle.close();checkSerial++;unsubscribe();editor.destroy();}};
}
