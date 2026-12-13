// Import literal text only. A .txt file is never the report's save target.
export function importText(data){
 if(data.byteLength>1024*1024)throw Error('Choose a text file up to 1 MiB.');
 let text;
 try{text=new TextDecoder('utf-8',{fatal:true}).decode(data);}
 catch{throw Error('Choose a UTF-8 text file.');}
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))
  throw Error('This file contains control characters. Choose plain text.');
 const lines=text.split(/\r\n?|\n/,10001);
 if(lines.length>10000)throw Error('Choose a text file with at most 10,000 lines.');
 return {type:'doc',content:lines.map(line=>line
  ?{type:'paragraph',content:[{type:'text',text:line}]}:{type:'paragraph'})};
}
