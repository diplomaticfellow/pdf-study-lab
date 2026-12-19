import React, { useEffect, useRef, useState } from "react";
import { Check, Trash2, X, Link2 } from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist/types/src/display/api";
import type { NewPDFAnnotationInput, PDFAnnotation, PDFTextAnnotation, PDFRevisionSymbol, PDFPinAnnotation, PDFImageAnnotation, PDFCropAnnotation } from "./pdfTypes";
import { pdfSelectionPointer,pointerUriForAnnotation,parsePointer } from "../utils/pointers";
import { formatTimestamp } from "./pdfTypes";

export type PDFToolMode = "select" | "highlight" | "underline" | "bracket" | "text" | "pin" | PDFRevisionSymbol;
interface PDFPageCanvasProps {
 pdfDoc:PDFDocumentProxy; pdfId:string; pageNumber:number; containerWidth:number; zoom:number; defaultAspectRatio:number;
 activeTool:PDFToolMode; activeColor:string; activeStars:1|2|3|4|5|6|7; activeArrowStars:0|1|2|3; annotations:PDFAnnotation[];
 currentLessonNumber:number; currentLessonTitle:string; liveSeconds:number; playerReady:boolean; bookmarked:boolean;
 onAddAnnotation:(input:NewPDFAnnotationInput)=>void;
 onUpdateText:(id:string,updates:Partial<Pick<PDFTextAnnotation,"text"|"x"|"y"|"w"|"h"|"fontSize"|"fontFamily"|"bold"|"italic"|"underline"|"textColor"|"backgroundColor"|"backgroundOpacity"|"textAlign"|"padding">>)=>void;
 onUpdateAnnotation:(id:string,updates:Partial<PDFAnnotation>)=>void;
 onDeleteAnnotation:(id:string)=>void; onOpenPin:(noteId:string)=>void; onJumpToLectureTimestamp:(lessonNumber:number|undefined,seconds:number)=>void;
 focusPointer?:string|null;onOpenPointer?:(uri:string)=>void;onCreateReference?:(sourceUri:string,targetUri:string)=>void;onRegisterPointer?:(uri:string,label:string,previewText?:string)=>void;onEmbedPointer?:(uri:string,label:string,previewText?:string,previewImage?:string)=>void;
 registerPageElement:(pageNumber:number,el:HTMLDivElement|null)=>void;
}
type Point={x:number;y:number};
type Rect=Point&{w:number;h:number};
type ResizeEdge="n"|"ne"|"e"|"se"|"s"|"sw"|"w"|"nw";
type ResizeStart={id:string;clientX:number;clientY:number;rect:Rect;edge:ResizeEdge};
type PageTextSpan={id:number;text:string;start:number;end:number;left:number;top:number;width:number;height:number;fontSize:number;angle:number;dir:"ltr"|"rtl"};
type PageTextSelection={start:number;end:number;text:string;rect:Rect};
function clamp(value:number,min:number,max:number){return Math.max(min,Math.min(max,value))}
function alphaColor(color:string,opacity:number){
 const clean=color.replace("#","");
 if(clean.length!==6)return "transparent";
 const r=parseInt(clean.slice(0,2),16),g=parseInt(clean.slice(2,4),16),b=parseInt(clean.slice(4,6),16);
 return "rgba("+r+","+g+","+b+","+clamp(opacity,0,1)+")";
}
const FONT_STACKS={auto:"inherit",sans:"Arial, sans-serif",serif:"Georgia, serif",arabic:'Amiri, "Noto Naskh Arabic", serif'} as const;

export function PDFPageCanvas(props:PDFPageCanvasProps){
 const {pdfDoc,pdfId,pageNumber,containerWidth,zoom,defaultAspectRatio,activeTool,activeColor,activeStars,activeArrowStars,annotations,onAddAnnotation,onUpdateText,onUpdateAnnotation,onDeleteAnnotation,onOpenPin,onOpenPointer,onCreateReference,focusPointer,onRegisterPointer,onEmbedPointer,registerPageElement,bookmarked,currentLessonNumber,liveSeconds,playerReady}=props;
 const wrapperRef=useRef<HTMLDivElement|null>(null),canvasRef=useRef<HTMLCanvasElement|null>(null),overlayRef=useRef<HTMLDivElement|null>(null);
 const [isNearViewport,setIsNearViewport]=useState(pageNumber<=3);
 const [baseSize,setBaseSize]=useState<{width:number;height:number}|null>(null);
 const [dragOrigin,setDragOrigin]=useState<Point|null>(null),[dragCurrent,setDragCurrent]=useState<Point|null>(null);
 const [draftTextBox,setDraftTextBox]=useState<Rect|null>(null),[draftText,setDraftText]=useState(""),[draftReference,setDraftReference]=useState("");
 const [linkLectureTime,setLinkLectureTime]=useState(false);
 const [selectedTextId,setSelectedTextId]=useState<string|null>(null),[editingTextId,setEditingTextId]=useState<string|null>(null),[editText,setEditText]=useState("");
 const [selectedSymbolId,setSelectedSymbolId]=useState<string|null>(null),[selectedImageId,setSelectedImageId]=useState<string|null>(null),[selectedCropId,setSelectedCropId]=useState<string|null>(null);
 const [pageTextSpans,setPageTextSpans]=useState<PageTextSpan[]>([]),[pageTextSelection,setPageTextSelection]=useState<PageTextSelection|null>(null),[cropDragActive,setCropDragActive]=useState(false),[pointerFeedback,setPointerFeedback]=useState(""),[focusRect,setFocusRect]=useState<Rect|null>(null);
 const [resizeStart,setResizeStart]=useState<ResizeStart|null>(null),[resizePreview,setResizePreview]=useState<{id:string;rect:Rect}|null>(null);
 const [moveStart,setMoveStart]=useState<{id:string;clientX:number;clientY:number;rect:Rect}|null>(null),[movePreview,setMovePreview]=useState<{id:string;rect:Rect}|null>(null);
 const [markMoveStart,setMarkMoveStart]=useState<{id:string;clientX:number;clientY:number;kind:"point"|"rect"|"line";coords:Record<string,number>}|null>(null);
 const [markMovePreview,setMarkMovePreview]=useState<Record<string,number>|null>(null);
 const didMoveMarkRef=useRef(false);
 const targetCssWidth=Math.max(220,(containerWidth>0?containerWidth-24:360)*zoom);
 const cssWidth=targetCssWidth,cssHeight=baseSize?(baseSize.height/baseSize.width)*cssWidth:cssWidth*defaultAspectRatio;
 const textBoxes=annotations.filter((a):a is PDFTextAnnotation=>a.type==="text");
 const images=annotations.filter((a):a is PDFImageAnnotation=>a.type==="image");
 const symbols=annotations.filter(a=>a.type==="symbol");

 useEffect(()=>{const selected=textBoxes.find(a=>a.id===selectedTextId);if(!selected){setEditingTextId(null);return}setEditText(selected.text)},[selectedTextId,annotations]);
 useEffect(()=>{const element=wrapperRef.current;if(!element||typeof IntersectionObserver==="undefined"){setIsNearViewport(true);return}const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))setIsNearViewport(true)},{rootMargin:"700px 0px"});observer.observe(element);return()=>observer.disconnect()},[]);
 useEffect(()=>{
  if(!isNearViewport)return;
  let cancelled=false,renderTask:RenderTask|null=null;
  pdfDoc.getPage(pageNumber).then(page=>{
   if(cancelled)return;
   const unscaled=page.getViewport({scale:1});
   setBaseSize(previous=>previous&&previous.width===unscaled.width&&previous.height===unscaled.height?previous:{width:unscaled.width,height:unscaled.height});
   const canvas=canvasRef.current;if(!canvas)return;
   const displayScale=targetCssWidth/unscaled.width,dpr=typeof window!=="undefined"?Math.min(window.devicePixelRatio||1,2):1;
   const viewport=page.getViewport({scale:displayScale*dpr});
   canvas.width=Math.max(1,Math.floor(viewport.width));canvas.height=Math.max(1,Math.floor(viewport.height));
   const context=canvas.getContext("2d",{alpha:false});if(!context)return;
   context.fillStyle="#ffffff";context.fillRect(0,0,canvas.width,canvas.height);
   renderTask=page.render({canvas,viewport,background:"#ffffff"});return renderTask.promise;
  }).catch((error:unknown)=>{if(error&&typeof error==="object"&&"name"in error&&error.name==="RenderingCancelledException")return;if(!cancelled)console.error("Failed to render PDF page "+pageNumber,error)});
  return()=>{cancelled=true;try{renderTask?.cancel()}catch{}};
 },[pdfDoc,pageNumber,isNearViewport,targetCssWidth]);

 useEffect(()=>{
  if(!isNearViewport)return;
  let cancelled=false;
  pdfDoc.getPage(pageNumber).then(async page=>{
   const unscaled=page.getViewport({scale:1}),scale=targetCssWidth/unscaled.width,viewport=page.getViewport({scale});
   const content=await page.getTextContent();
   if(cancelled)return;
   let offset=0;const spans:PageTextSpan[]=[];
   for(const raw of content.items){
    if(!("str"in raw)||!raw.str)continue;
    const item=raw as {str:string;transform:number[];width:number;dir?:string};
    const t=item.transform,m=viewport.transform;
    const tx=[m[0]!*t[0]!+m[2]!*t[1]!,m[1]!*t[0]!+m[3]!*t[1]!,m[0]!*t[2]!+m[2]!*t[3]!,m[1]!*t[2]!+m[3]!*t[3]!,m[0]!*t[4]!+m[2]!*t[5]!+m[4]!,m[1]!*t[4]!+m[3]!*t[5]!+m[5]!];
    const fontSize=Math.max(5,Math.hypot(tx[2]!,tx[3]!)),height=fontSize*1.15,start=offset,end=start+item.str.length;
    spans.push({id:spans.length,text:item.str,start,end,left:tx[4]!,top:tx[5]!-fontSize*.86,width:Math.max(2,item.width*scale),height,fontSize,angle:Math.atan2(tx[1]!,tx[0]!),dir:item.dir==="rtl"?"rtl":"ltr"});
    offset=end+1;
   }
   if(!cancelled)setPageTextSpans(spans);
  }).catch(error=>{if(!cancelled)console.warn("Could not build selectable PDF text layer.",error)});
  return()=>{cancelled=true};
 },[pdfDoc,pageNumber,targetCssWidth,isNearViewport]);

 const handlePdfTextSelection=()=>{
  const selection=window.getSelection(),root=overlayRef.current;
  if(!selection||selection.isCollapsed||!root||!selection.toString().trim())return;
  const range=selection.getRangeAt(0);
  if(!root.contains(range.commonAncestorContainer))return;
  const findSpan=(node:Node)=>((node.nodeType===Node.ELEMENT_NODE?node as Element:node.parentElement)?.closest("[data-pdf-text-item]") as HTMLElement|null);
  const startSpan=findSpan(range.startContainer),endSpan=findSpan(range.endContainer);
  if(!startSpan||!endSpan)return;
  const start=Number(startSpan.dataset.start)+range.startOffset,end=Number(endSpan.dataset.start)+range.endOffset;
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return;
  const rect=range.getBoundingClientRect(),pageRect=root.getBoundingClientRect();
  setPageTextSelection({start,end,text:selection.toString(),rect:{x:clamp((rect.left-pageRect.left)/pageRect.width,0,1),y:clamp((rect.top-pageRect.top)/pageRect.height,0,1),w:clamp(rect.width/pageRect.width,0,1),h:clamp(rect.height/pageRect.height,0,1)}});
  setPointerFeedback("");
 };
 const saveQuotePointer=async(embed:boolean)=>{
  if(!pageTextSelection)return;
  const uri=pdfSelectionPointer(pdfId,pageNumber,pageTextSelection.start,pageTextSelection.end),label="Quote · p. "+pageNumber;
  onRegisterPointer?.(uri,label,pageTextSelection.text);
  if(embed)onEmbedPointer?.(uri,label,pageTextSelection.text);
  else{try{await navigator.clipboard.writeText(uri);setPointerFeedback("Quote pointer copied");}catch{setPointerFeedback(uri);}}
  setPageTextSelection(null);window.getSelection()?.removeAllRanges();
 };
 
   useEffect(()=>{
   if(!focusPointer)return;
   const pointer=parsePointer(focusPointer);
   if(!pointer||pointer.scheme!=="pdf"||pointer.pdfId!==pdfId||pointer.page!==pageNumber)return;
   let rect:Rect|null=null;
   if("rect"in pointer&&pointer.rect){rect={x:pointer.rect.x/100,y:pointer.rect.y/100,w:pointer.rect.width/100,h:pointer.rect.height/100};}
   else if("start"in pointer&&"end"in pointer){
    const selected=pageTextSpans.filter(span=>span.end>pointer.start&&span.start<pointer.end);
    if(selected.length){const left=Math.min(...selected.map(item=>item.left)),top=Math.min(...selected.map(item=>item.top)),right=Math.max(...selected.map(item=>item.left+item.width)),bottom=Math.max(...selected.map(item=>item.top+item.height));const root=overlayRef.current;if(root)rect={x:left/root.clientWidth,y:top/root.clientHeight,w:(right-left)/root.clientWidth,h:(bottom-top)/root.clientHeight};}
   }
   if(rect){setFocusRect(rect);const handle=window.setTimeout(()=>setFocusRect(null),1800);return()=>window.clearTimeout(handle);}
  },[focusPointer,pdfId,pageNumber,pageTextSpans]);
const getRelativeCoords=(clientX:number,clientY:number):Point=>{
  const rect=overlayRef.current?.getBoundingClientRect();if(!rect||!rect.width||!rect.height)return{x:.5,y:.5};
  return{x:clamp((clientX-rect.left)/rect.width,0,1),y:clamp((clientY-rect.top)/rect.height,0,1)};
 };
 const handlePointerDown=(event:React.PointerEvent<HTMLDivElement>)=>{
  if(activeTool==="select"){
   if(event.shiftKey&&!(event.target as HTMLElement).closest("[data-annot-ui]")){event.preventDefault();setCropDragActive(true);setPageTextSelection(null);const point=getRelativeCoords(event.clientX,event.clientY);setDragOrigin(point);setDragCurrent(point);try{event.currentTarget.setPointerCapture(event.pointerId)}catch{}return;}
   if(!(event.target as HTMLElement).closest("[data-annot-ui]")){setSelectedTextId(null);setSelectedSymbolId(null);setSelectedImageId(null);setSelectedCropId(null);setPageTextSelection(null);}return;
  }
  if((event.target as HTMLElement).closest("[data-annot-ui]"))return;
  setSelectedTextId(null);setSelectedSymbolId(null);setSelectedImageId(null);
  const point=getRelativeCoords(event.clientX,event.clientY);
  try{event.currentTarget.setPointerCapture(event.pointerId)}catch{}
  setDragOrigin(point);setDragCurrent(point);
  if(activeTool==="text"){setSelectedTextId(null);setSelectedSymbolId(null);setDraftTextBox(null)}
 };
 const handlePointerMove=(event:React.PointerEvent<HTMLDivElement>)=>{
  const rect=overlayRef.current?.getBoundingClientRect();
  if(markMoveStart&&rect&&rect.width>0&&rect.height>0){
   const dx=(event.clientX-markMoveStart.clientX)/rect.width,dy=(event.clientY-markMoveStart.clientY)/rect.height;
   if(Math.abs(event.clientX-markMoveStart.clientX)+Math.abs(event.clientY-markMoveStart.clientY)>3)didMoveMarkRef.current=true;
   const c=markMoveStart.coords;let moved:Record<string,number>;
   if(markMoveStart.kind==="point")moved={x:clamp((c.x??0)+dx,0,1),y:clamp((c.y??0)+dy,0,1)};
   else if(markMoveStart.kind==="line"){
    const x1=c.x1??0,y1=c.y1??0,x2=c.x2??0,y2=c.y2??0;
    const sx=clamp(dx,-Math.min(x1,x2),1-Math.max(x1,x2)),sy=clamp(dy,-Math.min(y1,y2),1-Math.max(y1,y2));
    moved={x1:x1+sx,y1:y1+sy,x2:x2+sx,y2:y2+sy};
   }else{const w=c.w??0,h=c.h??0;moved={x:clamp((c.x??0)+dx,0,1-w),y:clamp((c.y??0)+dy,0,1-h)};}
   setMarkMovePreview(moved);return;
  }
  if(moveStart&&rect&&rect.width>0&&rect.height>0){
   setMovePreview({id:moveStart.id,rect:{...moveStart.rect,x:clamp(moveStart.rect.x+(event.clientX-moveStart.clientX)/rect.width,0,1-moveStart.rect.w),y:clamp(moveStart.rect.y+(event.clientY-moveStart.clientY)/rect.height,0,1-moveStart.rect.h)}});return;
  }
  if(resizeStart&&rect&&rect.width>0&&rect.height>0){
   const dx=(event.clientX-resizeStart.clientX)/rect.width,dy=(event.clientY-resizeStart.clientY)/rect.height;
   let {x,y,w,h}=resizeStart.rect;const edge=resizeStart.edge;
   if(edge.includes("e"))w=clamp(w+dx,.035,1-x);
   if(edge.includes("s"))h=clamp(h+dy,.025,1-y);
   if(edge.includes("w")){const right=x+w;x=clamp(x+dx,0,right-.035);w=right-x}
   if(edge.includes("n")){const bottom=y+h;y=clamp(y+dy,0,bottom-.025);h=bottom-y}
   setResizePreview({id:resizeStart.id,rect:{x,y,w,h}});return;
  }
  if(!dragOrigin)return;
  setDragCurrent(getRelativeCoords(event.clientX,event.clientY));
 };
 const handlePointerUp=(event:React.PointerEvent<HTMLDivElement>)=>{
  const rect=overlayRef.current?.getBoundingClientRect();
  if(cropDragActive&&dragOrigin){const point=getRelativeCoords(event.clientX,event.clientY),x=Math.min(dragOrigin.x,point.x),y=Math.min(dragOrigin.y,point.y),w=Math.abs(point.x-dragOrigin.x),h=Math.abs(point.y-dragOrigin.y);if(w>.012&&h>.012)onAddAnnotation({type:"crop",page:pageNumber,color:activeColor,x,y,w:Math.min(1-x,w),h:Math.min(1-y,h)});setCropDragActive(false);setDragOrigin(null);setDragCurrent(null);try{event.currentTarget.releasePointerCapture(event.pointerId)}catch{}return;}
  if(moveStart){
   if(rect&&rect.width>0&&rect.height>0){const next=movePreview?.rect??{...moveStart.rect,x:clamp(moveStart.rect.x+(event.clientX-moveStart.clientX)/rect.width,0,1-moveStart.rect.w),y:clamp(moveStart.rect.y+(event.clientY-moveStart.clientY)/rect.height,0,1-moveStart.rect.h)};onUpdateAnnotation(moveStart.id,{x:next.x,y:next.y})}
   setMoveStart(null);setMovePreview(null);return;
  }
  if(resizeStart){
   const next=resizePreview?.rect??resizeStart.rect;onUpdateAnnotation(resizeStart.id,next);setResizeStart(null);setResizePreview(null);return;
  }
  if(markMoveStart){
   const rectNow=overlayRef.current?.getBoundingClientRect();let moved=markMovePreview??markMoveStart.coords;
   if(!markMovePreview&&rectNow&&rectNow.width>0&&rectNow.height>0){
    const dx=(event.clientX-markMoveStart.clientX)/rectNow.width,dy=(event.clientY-markMoveStart.clientY)/rectNow.height,c=markMoveStart.coords;
    if(markMoveStart.kind==="point")moved={x:clamp((c.x??0)+dx,0,1),y:clamp((c.y??0)+dy,0,1)};
    else if(markMoveStart.kind==="line"){const x1=c.x1??0,y1=c.y1??0,x2=c.x2??0,y2=c.y2??0,sx=clamp(dx,-Math.min(x1,x2),1-Math.max(x1,x2)),sy=clamp(dy,-Math.min(y1,y2),1-Math.max(y1,y2));moved={x1:x1+sx,y1:y1+sy,x2:x2+sx,y2:y2+sy};}
    else{const w=c.w??0,h=c.h??0;moved={x:clamp((c.x??0)+dx,0,1-w),y:clamp((c.y??0)+dy,0,1-h)};}
   }
   if(didMoveMarkRef.current)onUpdateAnnotation(markMoveStart.id,moved);
   setMarkMoveStart(null);setMarkMovePreview(null);return;
  }
  if(!dragOrigin){setDragCurrent(null);return}
  try{event.currentTarget.releasePointerCapture(event.pointerId)}catch{}
  const point=getRelativeCoords(event.clientX,event.clientY);
  if(activeTool==="highlight"){
   const x=Math.min(dragOrigin.x,point.x),y=Math.min(dragOrigin.y,point.y);
   onAddAnnotation({type:"highlight",page:pageNumber,color:activeColor,x,y,w:Math.min(1-x,Math.max(.035,Math.abs(point.x-dragOrigin.x))),h:Math.min(1-y,Math.max(.018,Math.abs(point.y-dragOrigin.y)))});
  }else if(activeTool==="underline"){
   const x1=Math.min(dragOrigin.x,point.x),x2=Math.max(x1+.035,Math.max(dragOrigin.x,point.x));
   onAddAnnotation({type:"underline",page:pageNumber,color:activeColor,x1,y1:dragOrigin.y,x2:Math.min(1,x2),y2:dragOrigin.y});
  }else if(activeTool==="bracket"){
   const x=Math.min(dragOrigin.x,point.x),y=Math.min(dragOrigin.y,point.y),w=Math.max(.025,Math.abs(point.x-dragOrigin.x)),h=Math.max(.015,Math.abs(point.y-dragOrigin.y));
   onAddAnnotation({type:"bracket",page:pageNumber,color:activeColor,x,y,w:Math.min(1-x,w),h:Math.min(1-y,h)});
  }else if(activeTool==="text"){
   const rawW=Math.abs(point.x-dragOrigin.x),rawH=Math.abs(point.y-dragOrigin.y);
   const w=Math.min(1,Math.max(.12,rawW)),h=Math.min(1,Math.max(.045,rawH));
   const x=Math.min(Math.min(dragOrigin.x,point.x),1-w),y=Math.min(Math.min(dragOrigin.y,point.y),1-h);
   setDraftText("");setDraftReference("");setLinkLectureTime(false);setDraftTextBox({x,y,w,h});
  }else if(activeTool==="pin"){
   onAddAnnotation({type:"pin",page:pageNumber,color:activeColor,x:point.x,y:point.y});
  }else if(activeTool==="tick"||activeTool==="square"||activeTool==="arrow"||activeTool==="optional-arrow"||activeTool==="star"||activeTool==="memorise"){
   onAddAnnotation({type:"symbol",page:pageNumber,color:activeColor,x:point.x,y:point.y,symbol:activeTool,stars:activeTool==="star"?activeStars:undefined,arrowStars:activeTool==="arrow"&&activeArrowStars?activeArrowStars:undefined});
  }
  setDragOrigin(null);setDragCurrent(null);
 };
 const saveTextBox=(event:React.FormEvent)=>{
  event.preventDefault();if(!draftTextBox||!draftText.trim())return;
  onAddAnnotation({type:"text",page:pageNumber,color:activeColor,...draftTextBox,fontSize:14,fontFamily:"auto",bold:false,italic:false,underline:false,textColor:"#171310",backgroundColor:"#fff0c8",backgroundOpacity:0,textAlign:"left",padding:0,referenceNumber:draftReference.trim()||undefined,text:draftText.trim(),lessonNumber:linkLectureTime?currentLessonNumber:undefined,lectureSeconds:linkLectureTime&&playerReady?liveSeconds:undefined,lectureTimestampFormatted:linkLectureTime&&playerReady?formatTimestamp(liveSeconds):undefined});
  setDraftTextBox(null);setDraftText("");setSelectedTextId(null);
 };
 const previewHighlight=dragOrigin&&dragCurrent&&activeTool==="highlight"?{x:Math.min(dragOrigin.x,dragCurrent.x),y:Math.min(dragOrigin.y,dragCurrent.y),w:Math.max(.02,Math.abs(dragCurrent.x-dragOrigin.x)),h:Math.max(.012,Math.abs(dragCurrent.y-dragOrigin.y))}:null;
 const previewUnderline=dragOrigin&&dragCurrent&&activeTool==="underline"?{x1:Math.min(dragOrigin.x,dragCurrent.x),x2:Math.max(Math.min(dragOrigin.x,dragCurrent.x)+.02,Math.max(dragOrigin.x,dragCurrent.x)),y:dragOrigin.y}:null;
 const previewBracket=dragOrigin&&dragCurrent&&activeTool==="bracket"?{x:Math.min(dragOrigin.x,dragCurrent.x),y:Math.min(dragOrigin.y,dragCurrent.y),w:Math.abs(dragCurrent.x-dragOrigin.x),h:Math.abs(dragCurrent.y-dragOrigin.y)}:null;
 const previewTextBox=dragOrigin&&dragCurrent&&activeTool==="text"?{x:Math.min(dragOrigin.x,dragCurrent.x),y:Math.min(dragOrigin.y,dragCurrent.y),w:Math.abs(dragCurrent.x-dragOrigin.x),h:Math.abs(dragCurrent.y-dragOrigin.y)}:null;
 const previewCrop=dragOrigin&&dragCurrent&&cropDragActive?{x:Math.min(dragOrigin.x,dragCurrent.x),y:Math.min(dragOrigin.y,dragCurrent.y),w:Math.abs(dragOrigin.x-dragCurrent.x),h:Math.abs(dragOrigin.y-dragCurrent.y)}:null;
 const startMarkMove=(event:React.PointerEvent<Element>,item:PDFAnnotation,kind:"point"|"rect"|"line")=>{
  if(activeTool!=="select"||(event.target as HTMLElement).closest("[data-annot-control]"))return;
  event.preventDefault();event.stopPropagation();
  try{overlayRef.current?.setPointerCapture(event.pointerId)}catch{}
  const coords:Record<string,number>=item.type==="underline"?{x1:item.x1,y1:item.y1,x2:item.x2,y2:item.y2}:{x:item.x,y:item.y,w:"w"in item?item.w:0,h:"h"in item?item.h:0};
  setSelectedTextId(null);setSelectedImageId(null);setSelectedSymbolId(item.type==="symbol"?item.id:null);
  didMoveMarkRef.current=false;setMarkMovePreview(null);
  setMarkMoveStart({id:item.id,clientX:event.clientX,clientY:event.clientY,kind,coords});
 };
 const startMove=(event:React.PointerEvent<HTMLDivElement>,item:PDFTextAnnotation|PDFImageAnnotation)=>{
  if(activeTool!=="select"||editingTextId===item.id||(event.target as HTMLElement).closest("[data-annot-control]"))return;
  event.preventDefault();event.stopPropagation();try{event.currentTarget.setPointerCapture(event.pointerId)}catch{}
  setSelectedTextId(item.type==="text"?item.id:null);setSelectedImageId(item.type==="image"?item.id:null);setSelectedSymbolId(null);setMoveStart({id:item.id,clientX:event.clientX,clientY:event.clientY,rect:{x:item.x,y:item.y,w:item.w,h:item.h}});
  setMovePreview({id:item.id,rect:{x:item.x,y:item.y,w:item.w,h:item.h}});
 };
 const startResize=(event:React.PointerEvent<HTMLButtonElement>,item:PDFTextAnnotation|PDFImageAnnotation|PDFCropAnnotation,edge:ResizeEdge)=>{
  event.preventDefault();event.stopPropagation();try{event.currentTarget.setPointerCapture(event.pointerId)}catch{}
  setSelectedTextId(item.type==="text"?item.id:null);setSelectedImageId(item.type==="image"?item.id:null);setSelectedCropId(item.type==="crop"?item.id:null);setResizeStart({id:item.id,clientX:event.clientX,clientY:event.clientY,rect:{x:item.x,y:item.y,w:item.w,h:item.h},edge});
  setResizePreview({id:item.id,rect:{x:item.x,y:item.y,w:item.w,h:item.h}});
 };
 const toolHandleStyle=(position:Record<string,string>):React.CSSProperties=>({position:"absolute",width:9,height:9,borderRadius:2,background:"#d8aa63",border:"1px solid #4b2618",zIndex:30,...position});
 const resizeHandles: {edge:ResizeEdge;style:React.CSSProperties}[]=[
  {edge:"nw",style:toolHandleStyle({left:"-5px",top:"-5px",cursor:"nwse-resize"})},
  {edge:"n",style:toolHandleStyle({left:"calc(50% - 4px)",top:"-5px",cursor:"ns-resize"})},
  {edge:"ne",style:toolHandleStyle({right:"-5px",top:"-5px",cursor:"nesw-resize"})},
  {edge:"e",style:toolHandleStyle({right:"-5px",top:"calc(50% - 4px)",cursor:"ew-resize"})},
  {edge:"se",style:toolHandleStyle({right:"-5px",bottom:"-5px",cursor:"nwse-resize"})},
  {edge:"s",style:toolHandleStyle({left:"calc(50% - 4px)",bottom:"-5px",cursor:"ns-resize"})},
  {edge:"sw",style:toolHandleStyle({left:"-5px",bottom:"-5px",cursor:"nesw-resize"})},
  {edge:"w",style:toolHandleStyle({left:"-5px",top:"calc(50% - 4px)",cursor:"ew-resize"})},
 ];
 const isArabic=(value:string)=>/[\u0600-\u06FF]/.test(value);
 const renderTextWithLinks=(value:string)=>{const parts:React.ReactNode[]=[];const pattern=/\[\[((?:note|pdf|media):\/\/[^|\]]+)(?:\|([^\]]+))?\]\]/g;let last=0,match:RegExpExecArray|null;while((match=pattern.exec(value))){if(match.index>last)parts.push(value.slice(last,match.index));const uri=match[1]!,label=match[2]??uri;parts.push(<button key={match.index} type="button" onClick={event=>{event.stopPropagation();onOpenPointer?.(uri)}} className="pdf-inline-pointer">{label}</button>);last=pattern.lastIndex;}if(last<value.length)parts.push(value.slice(last));return parts.length?parts:value;};

 return <div data-page={pageNumber} data-darkreader-ignore ref={element=>{wrapperRef.current=element;registerPageElement(pageNumber,element)}} style={{width:cssWidth+"px",height:cssHeight+"px"}} className="pdf-page-shell relative mx-auto bg-white shadow-lg flex-shrink-0 select-none">
  <canvas ref={canvasRef} style={{width:cssWidth+"px",height:cssHeight+"px",display:"block",backgroundColor:"#fff",colorScheme:"light",filter:"none",mixBlendMode:"normal",forcedColorAdjust:"none"}} data-darkreader-ignore/>
  <div ref={overlayRef} data-testid={"pdf-page-overlay-"+pageNumber} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={()=>{setDragOrigin(null);setDragCurrent(null);setCropDragActive(false);setResizeStart(null);setResizePreview(null);setMoveStart(null);setMovePreview(null);setMarkMoveStart(null);setMarkMovePreview(null)}} style={{touchAction:activeTool==="select"?"auto":"none"}} className={"absolute inset-0 "+(activeTool==="select"?"cursor-default":"cursor-crosshair")}>
   {bookmarked&&<div data-annot-ui title="Bookmarked revision page" style={{position:"absolute",right:0,top:0,width:0,height:0,borderTop:"30px solid #710912",borderLeft:"30px solid transparent",filter:"drop-shadow(0 1px 1px #0005)"}}/>}
   <div className="pdf-text-layer" onMouseUp={handlePdfTextSelection} style={{position:"absolute",inset:0,pointerEvents:activeTool==="select"?"auto":"none",userSelect:"text",overflow:"hidden"}}>
    {pageTextSpans.map(item=><span key={item.id} data-pdf-text-item data-start={item.start} data-end={item.end} dir={item.dir} style={{position:"absolute",left:item.left,top:item.top,width:item.width,height:item.height,fontSize:item.fontSize,lineHeight:item.height+"px",fontFamily:"Arial, sans-serif",whiteSpace:"pre",color:"transparent",userSelect:"text",transformOrigin:"left top",transform:"rotate("+item.angle+"rad)",cursor:"text"}}>{item.text}</span>)}
   </div>
   {pageTextSelection&&<div data-annot-ui className="pdf-selection-popover" style={{position:"absolute",left:pageTextSelection.rect.x*100+"%",top:Math.max(0,pageTextSelection.rect.y*100-5)+"%",transform:"translateY(-100%)",zIndex:60,display:"flex",alignItems:"center",gap:6,padding:"6px 8px",background:"#171310",border:"1px solid #c28d39",borderRadius:5,boxShadow:"0 4px 16px #0008",whiteSpace:"nowrap"}} onPointerDown={event=>event.stopPropagation()} onMouseDown={event=>event.preventDefault()}>
    <span style={{fontSize:10,color:"#ead9bd",maxWidth:160,overflow:"hidden",textOverflow:"ellipsis"}}>{pageTextSelection.text.slice(0,55)}{pageTextSelection.text.length>55?"…":""}</span>
    <button type="button" onClick={()=>void saveQuotePointer(false)} style={{fontSize:10,color:"#f1dfc4",background:"#362822",border:0,padding:"4px 7px",borderRadius:3}}>Copy quote link</button>
    <button type="button" onClick={()=>void saveQuotePointer(true)} style={{fontSize:10,color:"#fff",background:"#710912",border:0,padding:"4px 7px",borderRadius:3}}>Embed in note</button>
    <button type="button" onClick={()=>{setPageTextSelection(null);window.getSelection()?.removeAllRanges()}} title="Dismiss" style={{background:"transparent",color:"#d7c6ad",border:0,padding:"2px"}}><X size={12}/></button>
   </div>}
   {pointerFeedback&&<div data-annot-ui style={{position:"absolute",left:"50%",top:10,transform:"translateX(-50%)",zIndex:61,background:"#171310",color:"#ead9bd",border:"1px solid #c28d39",padding:"4px 8px",fontSize:10}}>{pointerFeedback}</div>}

   {annotations.filter(a=>a.type==="highlight").map(item=>item.type==="highlight"?<div key={item.id} style={{left:(markMoveStart?.id===item.id?(markMovePreview?.x??item.x):item.x)*100+"%",top:(markMoveStart?.id===item.id?(markMovePreview?.y??item.y):item.y)*100+"%",width:item.w*100+"%",height:item.h*100+"%",backgroundColor:item.color,opacity:.42,mixBlendMode:"multiply",position:"absolute",pointerEvents:activeTool==="select"?"auto":"none",cursor:activeTool==="select"?"move":"default"}} onPointerDown={event=>startMarkMove(event,item,"rect")}/>:null)}
   {annotations.filter((item):item is PDFCropAnnotation=>item.type==="crop").map(item=>{const selected=selectedCropId===item.id,x=markMoveStart?.id===item.id?(markMovePreview?.x??item.x):item.x,y=markMoveStart?.id===item.id?(markMovePreview?.y??item.y):item.y;return <div key={item.id} data-annot-ui onPointerDown={event=>startMarkMove(event,item,"rect")} onClick={event=>{event.stopPropagation();setSelectedCropId(item.id);setSelectedTextId(null);setSelectedImageId(null);setSelectedSymbolId(null)}} style={{position:"absolute",left:x*100+"%",top:y*100+"%",width:item.w*100+"%",height:item.h*100+"%",border:"1.5px dashed "+item.color,background:"rgba(194,141,57,.06)",cursor:activeTool==="select"?"move":"default",boxSizing:"border-box",zIndex:8}} title="PDF region pointer · drag to move">{selected&&<span style={{position:"absolute",left:0,top:0,fontSize:9,padding:"1px 4px",background:item.color,color:"#fff"}}>CROP</span>}{selected&&<button type="button" data-annot-ui data-annot-control title="Embed this crop in the active note" onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();const source=canvasRef.current;if(!source)return;const cropCanvas=document.createElement("canvas");cropCanvas.width=Math.max(1,Math.round(source.width*item.w));cropCanvas.height=Math.max(1,Math.round(source.height*item.h));const ctx=cropCanvas.getContext("2d");if(!ctx)return;ctx.drawImage(source,Math.round(source.width*item.x),Math.round(source.height*item.y),cropCanvas.width,cropCanvas.height,0,0,cropCanvas.width,cropCanvas.height);const uri=pointerUriForAnnotation(pdfId,item),image=cropCanvas.toDataURL("image/jpeg",.82);onRegisterPointer?.(uri,"PDF crop · p. "+pageNumber);onEmbedPointer?.(uri,"PDF crop · p. "+pageNumber,undefined,image);}} style={{position:"absolute",left:0,bottom:0,background:"#710912",color:"#fff",border:0,padding:"3px 6px",fontSize:9,zIndex:20}}>Embed crop</button>}{selected&&resizeHandles.map(handle=><button key={handle.edge} type="button" data-annot-ui data-annot-control title="Resize crop region" onPointerDown={event=>startResize(event,item,handle.edge)} style={handle.style}/>)}</div>})}
   {previewCrop&&<div data-annot-ui style={{position:"absolute",left:previewCrop.x*100+"%",top:previewCrop.y*100+"%",width:previewCrop.w*100+"%",height:previewCrop.h*100+"%",border:"2px dashed #c28d39",background:"rgba(194,141,57,.10)",pointerEvents:"none",boxSizing:"border-box"}}/>}
   {(annotations.some(a=>a.type==="underline")||previewUnderline)&&<svg className={"absolute inset-0 w-full h-full "+(activeTool==="select"?"pointer-events-auto":"pointer-events-none")}>{annotations.filter(a=>a.type==="underline").map(item=>item.type==="underline"?<line key={item.id} x1={(markMoveStart?.id===item.id?(markMovePreview?.x1??item.x1):item.x1)*100+"%"} y1={(markMoveStart?.id===item.id?(markMovePreview?.y1??item.y1):item.y1)*100+"%"} x2={(markMoveStart?.id===item.id?(markMovePreview?.x2??item.x2):item.x2)*100+"%"} y2={(markMoveStart?.id===item.id?(markMovePreview?.y2??item.y2):item.y2)*100+"%"} stroke={item.color} strokeWidth={2.5} strokeLinecap="round" style={{pointerEvents:activeTool==="select"?"stroke":"none",cursor:"move"}} onPointerDown={event=>startMarkMove(event,item,"line")}/>:null)}{previewUnderline&&<line x1={previewUnderline.x1*100+"%"} y1={previewUnderline.y*100+"%"} x2={previewUnderline.x2*100+"%"} y2={previewUnderline.y*100+"%"} stroke={activeColor} strokeWidth={2.5} strokeDasharray="4 2"/>}</svg>}
   {(annotations.some(a=>a.type==="bracket")||previewBracket)&&<svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className={"absolute inset-0 w-full h-full "+(activeTool==="select"?"pointer-events-auto":"pointer-events-none")}>{annotations.filter(a=>a.type==="bracket").map(item=>{if(item.type!=="bracket")return null;const x=markMoveStart?.id===item.id?(markMovePreview?.x??item.x):item.x,y=markMoveStart?.id===item.id?(markMovePreview?.y??item.y):item.y;return <g key={item.id} fill="none" stroke={item.color} strokeWidth="2.5" strokeLinecap="square" style={{pointerEvents:activeTool==="select"?"stroke":"none",cursor:"move"}} onPointerDown={event=>startMarkMove(event,item,"rect")}><path d={"M "+(x*1000)+" "+(y*1000)+" h 14 M "+(x*1000)+" "+(y*1000)+" v "+(item.h*1000)+" h 14 M "+((x+item.w)*1000)+" "+(y*1000)+" h -14 M "+((x+item.w)*1000)+" "+(y*1000)+" v "+(item.h*1000)+" h -14"}/></g>})}{previewBracket&&<rect x={previewBracket.x*1000} y={previewBracket.y*1000} width={previewBracket.w*1000} height={previewBracket.h*1000} fill="none" stroke={activeColor} strokeWidth="2" strokeDasharray="4 3"/>}</svg>}
   {previewHighlight&&<div style={{left:previewHighlight.x*100+"%",top:previewHighlight.y*100+"%",width:previewHighlight.w*100+"%",height:previewHighlight.h*100+"%",backgroundColor:activeColor,opacity:.42,position:"absolute",pointerEvents:"none"}}/>}{focusRect&&<div className="pdf-pointer-focus" style={{left:focusRect.x*100+"%",top:focusRect.y*100+"%",width:Math.max(.01,focusRect.w)*100+"%",height:Math.max(.01,focusRect.h)*100+"%"}}/>}
   {previewTextBox&&<div style={{left:previewTextBox.x*100+"%",top:previewTextBox.y*100+"%",width:previewTextBox.w*100+"%",height:previewTextBox.h*100+"%",border:"1px dashed "+activeColor,position:"absolute",pointerEvents:"none"}}/>}
   {annotations.filter((item):item is PDFPinAnnotation=>item.type==="pin").map(item=><button key={item.id} type="button" data-annot-ui className="pdf-numbered-pin" style={{left:(markMoveStart?.id===item.id?(markMovePreview?.x??item.x):item.x)*100+"%",top:(markMoveStart?.id===item.id?(markMovePreview?.y??item.y):item.y)*100+"%",background:item.color,cursor:activeTool==="select"?"move":"pointer"}} onPointerDown={event=>startMarkMove(event,item,"point")} onClick={event=>{event.stopPropagation();if(didMoveMarkRef.current){didMoveMarkRef.current=false;return;}if(item.noteId)onOpenPin(item.noteId)}} title={"Open note "+(item.number??"")+" · drag to move · page "+pageNumber}>{item.number??"?"}</button>)}
   {symbols.map(item=>{
     if(item.type!=="symbol")return null;
     const glyph=item.symbol==="tick"?"✓":item.symbol==="square"?"□":item.symbol==="arrow"?"➜"+(item.arrowStars?" "+"★".repeat(item.arrowStars):""):item.symbol==="optional-arrow"?"⇢":item.symbol==="memorise"?"M":"★".repeat(item.stars||1);
     const title=item.symbol==="tick"?"Must-read; highest priority":item.symbol==="square"?"Very important; read the complete item":item.symbol==="arrow"?"Read the whole paragraph":item.symbol==="optional-arrow"?"Optional reading":item.symbol==="memorise"?"Memorise exact wording":(item.stars||1)+"-star importance";
     const x=markMoveStart?.id===item.id?(markMovePreview?.x??item.x):item.x,y=markMoveStart?.id===item.id?(markMovePreview?.y??item.y):item.y;
     return <div key={item.id} data-annot-ui onClick={event=>{event.stopPropagation();setSelectedSymbolId(item.id);setSelectedTextId(null);setSelectedImageId(null)}} style={{position:"absolute",left:x*100+"%",top:y*100+"%",transform:"translate(-50%,-50%)",color:item.color,fontSize:item.symbol==="square"||item.symbol==="memorise"?24:22,fontWeight:800,lineHeight:1,cursor:activeTool==="select"?"move":"pointer",textShadow:"0 1px 1px #fff",padding:item.symbol==="memorise"?"2px 5px":1,border:item.symbol==="memorise"?"2px solid "+item.color:"none",borderRadius:item.symbol==="memorise"?3:0,background:item.symbol==="memorise"?"#fff":"transparent"}} onPointerDown={event=>startMarkMove(event,item,"point")} title={title}>
      {glyph}{selectedSymbolId===item.id&&<button data-annot-control onClick={event=>{event.stopPropagation();onDeleteAnnotation(item.id);setSelectedSymbolId(null)}} title="Delete mark" style={{position:"absolute",left:"100%",top:"-8px",background:"#710912",color:"#fff",border:0,borderRadius:9,fontSize:10,width:18,height:18,cursor:"pointer"}}><X size={10}/></button>}
     </div>;
    })}
    {images.map(item=>{
     const selected=selectedImageId===item.id,preview=resizePreview?.id===item.id?resizePreview.rect:null,moved=movePreview?.id===item.id?movePreview.rect:null,rect=moved??preview??{x:item.x,y:item.y,w:item.w,h:item.h};
     return <div key={item.id} data-annot-ui onPointerDown={event=>startMove(event,item)} onClick={event=>{event.stopPropagation();setSelectedImageId(item.id);setSelectedTextId(null);setSelectedSymbolId(null)}} style={{position:"absolute",left:rect.x*100+"%",top:rect.y*100+"%",width:rect.w*100+"%",height:rect.h*100+"%",outline:selected?"1px dashed #c28d39":"none",cursor:activeTool==="select"?"move":"default",zIndex:10}}>
      <img src={item.src} alt={item.alt??"Study image"} draggable={false} style={{width:"100%",height:"100%",objectFit:"contain",pointerEvents:"none"}}/>
      {selected&&resizeHandles.map(handle=><button key={handle.edge} type="button" data-annot-ui data-annot-control title="Resize image" onPointerDown={event=>startResize(event,item,handle.edge)} style={handle.style}/>)}
      {selected&&<button type="button" data-annot-ui data-annot-control title="Delete image" onClick={event=>{event.stopPropagation();onDeleteAnnotation(item.id);setSelectedImageId(null)}} style={{position:"absolute",right:0,top:0,background:"#710912",color:"#fff",border:0,padding:3}}><Trash2 size={12}/></button>}
     </div>;
    })}
    {textBoxes.map(item=>{
     const selected=selectedTextId===item.id,editing=editingTextId===item.id,preview=resizePreview?.id===item.id?resizePreview.rect:null,moved=movePreview?.id===item.id?movePreview.rect:null,rect=moved??preview??{x:item.x,y:item.y,w:item.w,h:item.h};
     const fontFamily=item.fontFamily==="arabic"?FONT_STACKS.arabic:item.fontFamily==="serif"?FONT_STACKS.serif:item.fontFamily==="sans"?FONT_STACKS.sans:(isArabic(item.text)?FONT_STACKS.arabic:FONT_STACKS.auto);
     return <div key={item.id} data-annot-ui onPointerDown={event=>startMove(event,item)} onClick={event=>{event.stopPropagation();setSelectedTextId(item.id);setSelectedSymbolId(null);setSelectedImageId(null)}} onDoubleClick={event=>{event.stopPropagation();setEditingTextId(item.id);setEditText(item.text)}} style={{position:"absolute",left:rect.x*100+"%",top:rect.y*100+"%",width:rect.w*100+"%",height:rect.h*100+"%",outline:selected?"1px dashed #c28d39":"none",backgroundColor:alphaColor(item.backgroundColor||"#fff0c8",item.backgroundOpacity??0),color:item.textColor||"#171310",fontSize:(item.fontSize||14)*zoom+"px",fontFamily,fontWeight:item.bold?"700":"400",fontStyle:item.italic?"italic":"normal",textDecoration:item.underline?"underline":"none",textAlign:item.textAlign||"left",padding:(item.padding??0)*zoom+"px",lineHeight:1.28,whiteSpace:"pre-wrap",overflow:"visible",overflowWrap:"anywhere",cursor:activeTool==="select"?"move":"text",userSelect:editing?"text":"none"}}>
      {selected&&!editing&&<div data-annot-ui data-annot-control style={{position:"absolute",left:0,bottom:"100%",display:"flex",alignItems:"center",gap:3,padding:"3px 4px",background:"#171310",border:"1px solid #c28d39",zIndex:40,whiteSpace:"nowrap",boxShadow:"0 2px 8px #0005"}} onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}>
       <button type="button" title="Copy permanent pointer to this text annotation" onClick={async()=>{const uri=pointerUriForAnnotation(pdfId,item);onRegisterPointer?.(uri,"Text annotation · p. "+pageNumber,item.text);try{await navigator.clipboard.writeText(uri)}catch{window.prompt("Copy annotation pointer",uri)}}} style={{color:"#f0e5d2",background:"transparent",border:0,cursor:"pointer",fontSize:10}}><Link2 size={12}/></button><button type="button" title="Connect this annotation to another pointer" onClick={()=>{const target=window.prompt("Paste a destination pointer URI (note://, pdf://, media://):");if(!target)return;if(!parsePointer(target)){window.alert("That is not a valid Study Lab pointer URI.");return;}onCreateReference?.(pointerUriForAnnotation(pdfId,item),target)}} style={{color:"#f0e5d2",background:"transparent",border:0,cursor:"pointer",fontSize:10}}><Link2 size={12}/><span className="sr-only">Connect</span></button>
       <button type="button" title="Bold" onClick={()=>onUpdateText(item.id,{bold:!item.bold})} style={{background:item.bold?"#710912":"transparent",color:"#f0e5d2",border:0,padding:"2px 5px",fontWeight:900}}>B</button>
       <button type="button" title="Italic" onClick={()=>onUpdateText(item.id,{italic:!item.italic})} style={{background:item.italic?"#710912":"transparent",color:"#f0e5d2",border:0,padding:"2px 5px",fontStyle:"italic"}}>I</button>
       <button type="button" title="Underline" onClick={()=>onUpdateText(item.id,{underline:!item.underline})} style={{background:item.underline?"#710912":"transparent",color:"#f0e5d2",border:0,padding:"2px 5px",textDecoration:"underline"}}>U</button>
       <button type="button" title="Decrease font size" onClick={()=>onUpdateText(item.id,{fontSize:Math.max(6,(item.fontSize||14)-1)})} style={{color:"#f0e5d2",background:"transparent",border:0}}>A−</button>
       <input title="Text size" aria-label="Text size" type="number" min="6" max="96" value={item.fontSize||14} onChange={event=>onUpdateText(item.id,{fontSize:clamp(Number(event.target.value)||6,6,96)})} style={{width:35,padding:2,border:0,background:"#332821",color:"#fff",fontSize:10}}/>
       <button type="button" title="Increase font size" onClick={()=>onUpdateText(item.id,{fontSize:Math.min(96,(item.fontSize||14)+1)})} style={{color:"#f0e5d2",background:"transparent",border:0}}>A+</button>
       <input type="color" aria-label="Text color" title="Text color" value={item.textColor||"#171310"} onChange={event=>onUpdateText(item.id,{textColor:event.target.value})} style={{width:22,height:20,padding:0,border:0,background:"transparent"}}/>
       <select aria-label="Font family" title="Font family" value={item.fontFamily||"auto"} onChange={event=>onUpdateText(item.id,{fontFamily:event.target.value as PDFTextAnnotation["fontFamily"]})} style={{width:70,padding:2,fontSize:9,background:"#332821",color:"#fff",border:0}}><option value="auto">Auto</option><option value="sans">Sans</option><option value="serif">Serif</option><option value="arabic">Arabic</option></select>
       <button type="button" title="Toggle subtle background" onClick={()=>onUpdateText(item.id,{backgroundOpacity:(item.backgroundOpacity??0)>.1?0:.18})} style={{color:"#f0e5d2",background:(item.backgroundOpacity??0)>.1?"#710912":"transparent",border:0,padding:"2px 4px"}}>BG</button>
       <select aria-label="Text alignment" title="Text alignment" value={item.textAlign||"left"} onChange={event=>onUpdateText(item.id,{textAlign:event.target.value as PDFTextAnnotation["textAlign"]})} style={{width:52,padding:2,fontSize:9,background:"#332821",color:"#fff",border:0}}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select>
       <button type="button" title="Edit text" onClick={()=>{setEditingTextId(item.id);setEditText(item.text)}} style={{color:"#f0e5d2",background:"transparent",border:0,cursor:"pointer",fontSize:10}}>Edit</button>
       <button type="button" title="Delete text box" onClick={()=>onDeleteAnnotation(item.id)} style={{color:"#e7a5a5",background:"transparent",border:0,cursor:"pointer"}}><Trash2 size={11}/></button>
      </div>}
      {editing?<div data-annot-ui data-annot-control style={{display:"flex",flexDirection:"column",height:"100%",background:"rgba(255,255,255,.9)",outline:"1px dashed #c28d39",padding:3}}><textarea autoFocus value={editText} onChange={event=>setEditText(event.target.value)} dir={isArabic(editText)?"rtl":"auto"} style={{width:"100%",height:"100%",minHeight:20,resize:"none",border:0,outline:0,background:"transparent",color:item.textColor||"#171310",fontSize:(item.fontSize||14)*zoom+"px",fontFamily,fontWeight:item.bold?"700":"400",fontStyle:item.italic?"italic":"normal"}} aria-label="Edit text object"/><div style={{display:"flex",justifyContent:"flex-end",gap:5}}><button type="button" onClick={()=>setEditingTextId(null)} style={{border:0,background:"transparent",fontSize:10}}>Cancel</button><button type="button" onClick={()=>{onUpdateText(item.id,{text:editText});setEditingTextId(null)}} style={{border:0,background:"#710912",color:"#fff",fontSize:10,padding:"2px 5px"}}><Check size={10}/> Save</button></div></div>:<span dir={isArabic(item.text)?"rtl":"auto"}>{renderTextWithLinks(item.text)}</span>}
      {selected&&!editing&&resizeHandles.map(handle=><button key={handle.edge} type="button" data-annot-ui data-annot-control title="Resize text object" onPointerDown={event=>startResize(event,item,handle.edge)} style={handle.style}/>)}
     </div>;
    })}
   {draftTextBox&&<form data-annot-ui onSubmit={saveTextBox} style={{position:"absolute",left:draftTextBox.x*100+"%",top:draftTextBox.y*100+"%",width:Math.max(90,draftTextBox.w*cssWidth)+"px",height:Math.max(54,draftTextBox.h*cssHeight)+"px",maxWidth:Math.max(90,(1-draftTextBox.x)*cssWidth)+"px",display:"flex",flexDirection:"column",padding:4,background:"rgba(255,255,255,.94)",outline:"1px dashed #c28d39",zIndex:50,boxShadow:"0 2px 10px #0004"}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",fontSize:9,color:"#710912"}}><strong>PAGE NOTE · {pageNumber}</strong><button type="button" onClick={()=>setDraftTextBox(null)} style={{border:0,background:"transparent",cursor:"pointer"}}><X size={11}/></button></div>
    <textarea autoFocus value={draftText} onChange={event=>setDraftText(event.target.value)} placeholder="Write a note on this page…" dir={/[\u0600-\u06FF]/.test(draftText)?"rtl":"auto"} style={{flex:1,minHeight:0,width:"100%",border:0,outline:0,resize:"none",background:"transparent",color:"#171310",fontSize:14,padding:2}}/>
    <div style={{display:"flex",alignItems:"center",gap:5,flexWrap:"wrap"}}><input aria-label="Margin reference number" value={draftReference} onChange={event=>setDraftReference(event.target.value.replace(/[^0-9]/g,""))} inputMode="numeric" placeholder="Ref #" style={{width:54,padding:2,border:"1px solid #d6c4a4",fontSize:9}}/>{playerReady&&<label style={{fontSize:9,color:"#362822"}}><input type="checkbox" checked={linkLectureTime} onChange={event=>setLinkLectureTime(event.target.checked)}/> Link lecture timestamp {formatTimestamp(liveSeconds)}</label>}<button type="submit" disabled={!draftText.trim()} style={{marginLeft:"auto",background:"#710912",color:"#fff",border:0,padding:"3px 8px",fontSize:10,cursor:"pointer"}}>Save</button></div>
   </form>}
  </div>
 </div>;
}
