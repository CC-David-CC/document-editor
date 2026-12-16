// Account mirror versions are unique. Temporary mirror versions are digests,
// so equal bytes also need the original entry and generation.
const hasRevision=file=>typeof file.acceptedRevision==='string'&&!!file.acceptedRevision;

export function matchesReport(context,prior,current){
 return !!prior.version&&current.version===prior.version&&
  (context.storage!=='temporary'||(hasRevision(prior)&&prior.acceptedRevision===current.acceptedRevision));
}

export function selectedReport(binding,file){
 return (!binding?.sha256||binding.sha256===file.sha256)&&
  (binding?.acceptedRevision==null||(hasRevision(binding)&&binding.acceptedRevision===file.acceptedRevision));
}

export function reportContext(context,path,owner,file){
 const launch={version:1,storage:'mirror',path,owner};
 if(context.storage==='temporary'){
  launch.storage='temporary';
  launch.sha256=file.sha256;
  launch.acceptedRevision=file.acceptedRevision;
 }
 return Object.freeze(launch);
}

export const changedReport='The original report changed or moved. Enter a different filename and choose Save As.';

export async function writeReportFile(context,path,bytes,previous,signal){
 const expected=previous?.version??null;
 const temporary=context.storage==='temporary';
 if(previous&&(expected===null||(temporary&&!hasRevision(previous))))throw Error(changedReport);
 try{
  return await context.files.write(path,bytes,expected,temporary&&previous?
    {previousRevision:previous.acceptedRevision,signal}:{signal});
 }catch(error){
  if(error.name==='MirrorConflict'||error.status===409)
   throw Error('The destination changed. Your edits are still open. Use a different filename or check Files.');
  throw error;
 }
}
