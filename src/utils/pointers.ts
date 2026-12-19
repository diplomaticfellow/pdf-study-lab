import type { PDFAnnotation } from "../components/pdfTypes";

export type PointerRect={x:number;y:number;width:number;height:number};
export type NotePointer={scheme:"note";noteId:string;blockId?:string};
export type PdfPagePointer={scheme:"pdf";pdfId:string;page:number};
export type PdfSelectionPointer={scheme:"pdf";pdfId:string;page:number;start:number;end:number};
export type PdfRectPointer={scheme:"pdf";pdfId:string;page:number;rect:PointerRect;annotationId?:string};
export type PdfAnnotationPointer={scheme:"pdf";pdfId:string;page:number;annotationId:string;rect?:PointerRect};
export type MediaPointer={scheme:"media";mediaId:string;seconds:number};
export type KnowledgePointer=NotePointer|PdfPagePointer|PdfSelectionPointer|PdfRectPointer|PdfAnnotationPointer|MediaPointer;
export type NoteBlock={id:string;noteId:string;text:string;index:number;type:string};
export type PointerReference={source:string;target:string;createdAt:number};
export type BacklinkIndex=Record<string,string[]>;

const encode=(value:string)=>encodeURIComponent(value);
const decode=(value:string)=>{try{return decodeURIComponent(value)}catch{return value}};
const fixed=(value:number)=>Number.isFinite(value)?Number(value.toFixed(3)):0;
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value));

export function notePointer(noteId:string,blockId?:string):string{
 return "note://"+encode(noteId)+(blockId?"#^"+encode(blockId):"");
}
export function pdfPagePointer(pdfId:string,page:number):string{
 return "pdf://"+encode(pdfId)+"#page="+Math.max(1,Math.floor(page));
}
export function pdfSelectionPointer(pdfId:string,page:number,start:number,end:number):string{
 const a=Math.max(0,Math.floor(Math.min(start,end))),b=Math.max(a,Math.floor(Math.max(start,end)));
 return "pdf://"+encode(pdfId)+"#page="+Math.max(1,Math.floor(page))+"&selection="+a+","+b;
}
export function pdfRectPointer(pdfId:string,page:number,rect:PointerRect,annotationId?:string):string{
 const values=[rect.x,rect.y,rect.width,rect.height].map(value=>fixed(clamp(value,0,100)));
 const hash=new URLSearchParams({page:String(Math.max(1,Math.floor(page))),rect:values.join(",")});
 if(annotationId)hash.set("annotation",annotationId);
 return "pdf://"+encode(pdfId)+"#"+hash.toString();
}
export function mediaPointer(mediaId:string,seconds:number):string{
 return "media://"+encode(mediaId)+"#t="+Math.max(0,fixed(seconds));
}
export function parsePointer(uri:string):KnowledgePointer|null{
 try{
  const prefix=uri.slice(0,uri.indexOf("://"));
  const rest=uri.slice(uri.indexOf("://")+3);
  if(!prefix||!rest)return null;
  const split=rest.indexOf("#");
  const resource=decode(split<0?rest:rest.slice(0,split));
  const fragment=split<0?"":rest.slice(split+1);
  if(prefix==="note"){
   const block=fragment.startsWith("^")?decode(fragment.slice(1)):undefined;
   return{scheme:"note",noteId:resource,blockId:block};
  }
  if(prefix==="media"){
   const params=new URLSearchParams(fragment),rawSeconds=params.get("t");
   if(rawSeconds===null)return null;
   const seconds=Number(rawSeconds);
   if(!Number.isFinite(seconds))return null;
   return{scheme:"media",mediaId:resource,seconds:Math.max(0,seconds)};
  }
  if(prefix!=="pdf")return null;
  const params=new URLSearchParams(fragment),page=Math.max(1,Math.floor(Number(params.get("page")??1)));
  const annotationId=params.get("annotation")??undefined;
  const selection=params.get("selection");
  if(selection){
   const [start,end]=selection.split(",").map(Number);
   if(!Number.isFinite(start)||!Number.isFinite(end))return null;
   return{scheme:"pdf",pdfId:resource,page,start:Math.max(0,Math.floor(Math.min(start,end))),end:Math.max(0,Math.floor(Math.max(start,end)))};
  }
  const rectValue=params.get("rect");
  if(rectValue){
   const values=rectValue.split(",").map(Number);
   if(values.length!==4||values.some(value=>!Number.isFinite(value)))return null;
   const [x,y,width,height]=values as [number,number,number,number];
   return{scheme:"pdf",pdfId:resource,page,rect:{x:clamp(x,0,100),y:clamp(y,0,100),width:clamp(width,0,100),height:clamp(height,0,100)},annotationId};
  }
  if(annotationId)return{scheme:"pdf",pdfId:resource,page,annotationId};
  return{scheme:"pdf",pdfId:resource,page};
 }catch{return null}
}
export function pointerLabel(pointer:KnowledgePointer):string{
 if(pointer.scheme==="note")return pointer.blockId?"Note block":"Note";
 if(pointer.scheme==="media")return "Media · "+Math.floor(pointer.seconds)+"s";
 if("start"in pointer&&"end"in pointer)return "PDF quote · p. "+pointer.page;
 if("rect"in pointer)return "PDF crop · p. "+pointer.page;
 if("annotationId"in pointer)return "PDF annotation · p. "+pointer.page;
 return "PDF page "+pointer.page;
}
export function pointerUriForAnnotation(pdfId:string,annotation:PDFAnnotation):string{
 const base={x:0,y:0,width:0,height:0};
 if(annotation.type==="highlight"||annotation.type==="bracket"||annotation.type==="text"||annotation.type==="image"||annotation.type==="crop"){
  return pdfRectPointer(pdfId,annotation.page,{x:annotation.x*100,y:annotation.y*100,width:annotation.w*100,height:annotation.h*100},annotation.id);
 }
 if(annotation.type==="underline"){
  return pdfRectPointer(pdfId,annotation.page,{
   x:Math.min(annotation.x1,annotation.x2)*100,
   y:Math.min(annotation.y1,annotation.y2)*100,
   width:Math.abs(annotation.x2-annotation.x1)*100,
   height:Math.max(.5,Math.abs(annotation.y2-annotation.y1))*100,
  },annotation.id);
 }
 if(annotation.type==="pin"||annotation.type==="symbol"){
  const x=annotation.x*100,y=annotation.y*100;
  return pdfRectPointer(pdfId,annotation.page,{x:clamp(x-1,0,98),y:clamp(y-1,0,98),width:2,height:2},annotation.id);
 }
 return pdfPagePointer(pdfId,1);
}
export function parseNoteBlocks(noteId:string,html:string):NoteBlock[]{
 if(typeof DOMParser==="undefined")return[];
 const doc=new DOMParser().parseFromString(html||"<p></p>","text/html");
 const nodes=Array.from(doc.body.querySelectorAll("p,h1,h2,h3,h4,blockquote,li"));
 return nodes.map((node,index)=>({
  id:node.getAttribute("data-block-id")||"legacy-"+(index+1),
  noteId,
  text:(node.textContent??"").trim(),
  index,
  type:node.tagName.toLowerCase(),
 })).filter(block=>block.text.length>0);
}
export function extractPointerUrisFromHtml(html:string):string[]{
 if(typeof DOMParser==="undefined")return[];
 const doc=new DOMParser().parseFromString(html||"","text/html");
 const values=new Set<string>();
 doc.querySelectorAll("[data-pointer-uri]").forEach(node=>{const uri=node.getAttribute("data-pointer-uri");if(uri&&parsePointer(uri))values.add(uri)});
 doc.querySelectorAll("a[href^='note://'],a[href^='pdf://'],a[href^='media://']").forEach(node=>{const uri=node.getAttribute("href");if(uri&&parsePointer(uri))values.add(uri)});
 return Array.from(values);
}
export function buildBacklinkIndex(references:PointerReference[]):BacklinkIndex{
 const index:BacklinkIndex={};
 for(const reference of references){
  if(!index[reference.target])index[reference.target]=[];
  if(!index[reference.target]!.includes(reference.source))index[reference.target]!.push(reference.source);
 }
 return index;
}
export function uniqueReferences(references:PointerReference[]):PointerReference[]{
 const map=new Map<string,PointerReference>();
 for(const reference of references){if(!reference.source||!reference.target||reference.source===reference.target)continue;map.set(reference.source+"\u0000"+reference.target,reference)}
 return Array.from(map.values());
}

export function extractPointerTokens(value:string):string[]{
 const found=new Set<string>();
 const pattern=/!??\[\[((?:note|pdf|media):\/\/[^\]]+)\]\]/g;
 let match:RegExpExecArray|null;
 while((match=pattern.exec(value))){if(parsePointer(match[1]!))found.add(match[1]!);}
 return Array.from(found);
}
export function extractNoteReferences(noteId:string,html:string):PointerReference[]{
 if(typeof DOMParser==="undefined")return[];
 const doc=new DOMParser().parseFromString(html||"","text/html");
 const blocks=Array.from(doc.body.querySelectorAll("p,h1,h2,h3,h4,blockquote,li"));
 const refs:PointerReference[]=[];
 blocks.forEach((block,index)=>{
  const blockId=block.getAttribute("data-block-id")||"legacy-"+(index+1);
  const source=notePointer(noteId,blockId);
  const uris=new Set<string>();
  block.querySelectorAll("[data-pointer-uri],a[href^='note://'],a[href^='pdf://'],a[href^='media://']").forEach(element=>{
   const uri=element.getAttribute("data-pointer-uri")||element.getAttribute("href");
   if(uri&&parsePointer(uri))uris.add(uri);
  });
  const text=block.textContent??"";
  for(const uri of extractPointerTokens(text))uris.add(uri);
  for(const uri of uris)refs.push({source,target:uri,createdAt:Date.now()});
 });
 // Also collect links outside block nodes (e.g. a document-level embed).
 doc.body.querySelectorAll("[data-pointer-uri],a[href^='note://'],a[href^='pdf://'],a[href^='media://']").forEach(element=>{
  const uri=element.getAttribute("data-pointer-uri")||element.getAttribute("href");
  if(uri&&parsePointer(uri)&&!refs.some(reference=>reference.target===uri))refs.push({source:notePointer(noteId),target:uri,createdAt:Date.now()});
 });
 return uniqueReferences(refs);
}
