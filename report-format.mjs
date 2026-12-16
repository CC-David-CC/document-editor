export const FORMAT='codi-document/1';
export const REPORT_EXTENSION=/\.codidoc$/i;
export const DEFAULT_REPORT_NAME='Untitled.codidoc';
const legacy=/\.doc$/i;
const wordHelp='Use WordCraft for .docx files.';
const legacyHelp='Only older Codi reports can open here as .doc. Convert Word .doc files to .docx first. '+wordHelp;

// All writes, including saves from older windows, go through this check.
// Recognizing a legacy suffix on read never permits writing to that path.
export function reportPath(context, value, current) {
 const text=value.trim();
 if(!text||text.endsWith('/'))throw Error('Enter a report filename.');
 const folder=current.slice(0,current.lastIndexOf('/')+1);
 const destination=text.startsWith('/')?text:text.includes('/')?'/'+text:folder+text;
 const resolved=context.path(destination);
 const name=resolved.slice(resolved.lastIndexOf('/')+1);
 if(!name.includes('.'))return context.path(resolved+'.codidoc');
 if(!REPORT_EXTENSION.test(name))throw Error('Save this Codi report as .codidoc. '+wordHelp);
 return resolved;
}

export function readReport(path,bytes){
 const migrating=legacy.test(path);
 if(!migrating&&!REPORT_EXTENSION.test(path))throw Error('Choose a .codidoc report. '+wordHelp);
 let value;
 try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
 catch{throw Error(migrating?legacyHelp:'This is not a valid Codi document. Choose a .codidoc report or a UTF-8 .txt file.');}
 if(value?.format!==FORMAT||!value.document)
  throw Error(migrating?legacyHelp:'This is not a supported Codi document.');
 return {document:value.document,saveAs:migrating?path.replace(legacy,'.codidoc'):null};
}
