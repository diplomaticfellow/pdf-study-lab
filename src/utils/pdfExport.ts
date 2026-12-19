import { PDFDocument, rgb, StandardFonts, type PDFPage, type RGB } from "pdf-lib";
import type { PDFAnnotation, PDFSymbolAnnotation } from "../components/pdfTypes";

function parseHexToRgb(hex:string):RGB{
 const clean=hex.replace("#","").trim();
 if(clean.length===3){const r=parseInt(clean[0]!+clean[0]!,16),g=parseInt(clean[1]!+clean[1]!,16),b=parseInt(clean[2]!+clean[2]!,16);if(![r,g,b].some(Number.isNaN))return rgb(r/255,g/255,b/255)}
 if(clean.length===6){const r=parseInt(clean.slice(0,2),16),g=parseInt(clean.slice(2,4),16),b=parseInt(clean.slice(4,6),16);if(![r,g,b].some(Number.isNaN))return rgb(r/255,g/255,b/255)}
 return rgb(194/255,141/255,57/255);
}
function toWinAnsiSafe(text:string){return text.replace(/[^\x20-\x7E\xA0-\xFF]/g,"?").trim()||"[Note]"}
function wrapText(text:string,maxChars:number){const words=text.split(/\s+/).filter(Boolean),lines:string[]=[];let line="";for(const word of words){if(!line)line=word.slice(0,maxChars);else if(line.length+1+word.length<=maxChars)line+=" "+word;else{lines.push(line);line=word.slice(0,maxChars)}}if(line)lines.push(line);return lines}
function bracketPath(page:PDFPage,x:number,y:number,w:number,h:number,pageWidth:number,pageHeight:number,color:RGB){
 const left=x*pageWidth,right=(x+w)*pageWidth,top=pageHeight-y*pageHeight,bottom=pageHeight-(y+h)*pageHeight;
 const arm=Math.min(12,Math.max(4,(bottom-top)*.22));
 const line=(x1:number,y1:number,x2:number,y2:number)=>page.drawLine({start:{x:x1,y:y1},end:{x:x2,y:y2},thickness:1.8,color,opacity:.95});
 line(left,top,left+arm,top);line(left,top,left,bottom);line(left,bottom,left+arm,bottom);
 line(right,top,right-arm,top);line(right,top,right,bottom);line(right,bottom,right-arm,bottom);
}
function symbolPath(page:PDFPage,annotation:PDFSymbolAnnotation,pageWidth:number,pageHeight:number){
 const cx=annotation.x*pageWidth,cy=pageHeight-annotation.y*pageHeight,color=parseHexToRgb(annotation.color),size=Math.max(8,(annotation.size??.026)*pageHeight);
 const line=(x1:number,y1:number,x2:number,y2:number)=>page.drawLine({start:{x:x1,y:y1},end:{x:x2,y:y2},thickness:2.2,color,opacity:.98});
 if(annotation.symbol==="tick"){line(cx-size*.5,cy,cx-size*.12,cy-size*.36);line(cx-size*.12,cy-size*.36,cx+size*.55,cy+size*.4);return}
 if(annotation.symbol==="square"){page.drawRectangle({x:cx-size*.55,y:cy-size*.55,width:size*1.1,height:size*1.1,borderColor:color,borderWidth:2,borderOpacity:.98,opacity:0});return}
 if(annotation.symbol==="memorise"){page.drawRectangle({x:cx-size*.62,y:cy-size*.62,width:size*1.24,height:size*1.24,borderColor:color,borderWidth:1.8,color:rgb(1,1,1),opacity:1});line(cx-size*.3,cy-size*.35,cx-size*.3,cy+size*.35);line(cx-size*.3,cy+size*.35,cx,cy-size*.05);line(cx,cy-size*.05,cx+size*.3,cy+size*.35);line(cx+size*.3,cy+size*.35,cx+size*.3,cy-size*.35);return}
 if(annotation.symbol==="arrow"||annotation.symbol==="optional-arrow"){line(cx-size*.55,cy,cx+size*.55,cy);line(cx+size*.55,cy,cx+size*.12,cy+size*.38);line(cx+size*.55,cy,cx+size*.12,cy-size*.38);return}
 const count=annotation.stars||1,starSize=11,totalWidth=count*starSize+(count-1)*1,startX=cx-totalWidth/2+starSize/2;
 for(let index=0;index<count;index++){
  const sx=startX+index*(starSize+2),outer=starSize/2,inner=outer*.42,points:{x:number;y:number}[]=[];
  for(let i=0;i<10;i++){const radius=i%2===0?outer:inner,angle=-Math.PI/2+i*Math.PI/5;points.push({x:sx+Math.cos(angle)*radius,y:cy+Math.sin(angle)*radius})}
  points.forEach((point,i)=>{const next=points[(i+1)%points.length]!;line(point.x,point.y,next.x,next.y)});
 }
}

async function textBoxPngBytes(annotation:Extract<PDFAnnotation,{type:"text"}>,width:number,boxHeight:number,availableHeight:number):Promise<{bytes:Uint8Array;height:number}|null>{
 if(typeof document==="undefined")return null;
 try{
  const scale=3,padding=Math.max(annotation.quote?7:0,annotation.padding??0),fontSize=Math.max(5,Math.min(96,annotation.fontSize??14));
  const hasArabic=/[\u0600-\u06FF]/.test(annotation.text);
  const timestamp=annotation.lectureSeconds!==undefined?"L"+(annotation.lessonNumber??"")+" · "+(annotation.lectureTimestampFormatted??""):"";
  const reference=/^\d+$/.test(annotation.referenceNumber??"")?annotation.referenceNumber!:"";
  const sourceCode=annotation.sourceCode??"";
  const top=padding+(timestamp?9:0)+(reference?14:0)+(sourceCode?9:0),contentWidth=Math.max(1,width-padding*2);
  const fontFamily=annotation.fontFamily==="serif"?"Georgia, serif":annotation.fontFamily==="sans"?"Arial, sans-serif":annotation.fontFamily==="arabic"?'Amiri, "Noto Naskh Arabic", serif':hasArabic?'Amiri, "Noto Naskh Arabic", serif':'Arial, "Segoe UI", sans-serif';
  const fontSpec=(size:number)=>(annotation.italic?"italic ":"")+(annotation.bold?"700 ":"400 ")+size+"px "+fontFamily;
  if(document.fonts?.load){try{await document.fonts.load(fontSpec(fontSize))}catch{}}
  const measure=document.createElement("canvas").getContext("2d");if(!measure)return null;
  const measureLayout=()=>{
   measure.font=fontSpec(fontSize);const lines:string[]=[];
   for(const paragraph of annotation.text.split(/\r?\n/)){
    let line="";
    for(const word of paragraph.split(/\s+/).filter(Boolean)){
     const candidate=line?line+" "+word:word;
     if(line&&measure.measureText(candidate).width>contentWidth){lines.push(line);line=""}
     if(measure.measureText(word).width<=contentWidth)line=line?line+" "+word:word;
     else for(const char of word){const next=line+char;if(line&&measure.measureText(next).width>contentWidth){lines.push(line);line=char}else line=next}
    }
    if(line)lines.push(line);else if(!paragraph.trim())lines.push("");
   }
   if(!lines.length)lines.push("");
   const lineHeight=fontSize*1.28;
   return{lines,lineHeight,requiredHeight:top+lines.length*lineHeight+padding};
  };
  const layout=measureLayout();
  if(layout.requiredHeight>availableHeight)throw new Error("Text object extends beyond the bottom of its PDF page. Move it higher or reduce its size before exporting.");
  const renderHeight=Math.min(availableHeight,Math.max(boxHeight,layout.requiredHeight));
  const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.ceil(width*scale));canvas.height=Math.max(1,Math.ceil(renderHeight*scale));
  const context=canvas.getContext("2d");if(!context)return null;context.scale(scale,scale);
  const backgroundOpacity=Math.max(0,Math.min(1,annotation.backgroundOpacity??0));
  if(backgroundOpacity>0){context.fillStyle=annotation.backgroundColor||"#fff0c8";context.globalAlpha=backgroundOpacity;context.fillRect(0,0,width,renderHeight);context.globalAlpha=1}
  if(annotation.quote){context.fillStyle=annotation.color;context.globalAlpha=.9;context.fillRect(hasArabic?width-3:0,0,3,renderHeight);context.globalAlpha=1}
  context.font=fontSpec(fontSize);context.fillStyle=annotation.textColor||"#171310";context.direction=hasArabic?"rtl":"ltr";
  const align=annotation.textAlign||(hasArabic?"right":"left");context.textAlign=align;
  const textX=align==="center"?width/2:align==="right"?width-padding:padding;
  if(timestamp){context.font='7px "Segoe UI", sans-serif';context.fillStyle=annotation.color;context.textAlign="left";context.direction="ltr";context.fillText(timestamp,padding,padding+7,contentWidth);context.font=fontSpec(fontSize);context.fillStyle=annotation.textColor||"#171310";context.direction=hasArabic?"rtl":"ltr";context.textAlign=align}
  if(reference){context.beginPath();context.fillStyle=annotation.color;context.arc(padding+6,padding+(timestamp?17:8),6,0,Math.PI*2);context.fill();context.font="bold 7px Arial";context.fillStyle="#fff";context.textAlign="center";context.direction="ltr";context.fillText(reference,padding+6,padding+(timestamp?19:10));context.font=fontSpec(fontSize);context.fillStyle=annotation.textColor||"#171310";context.textAlign=align;context.direction=hasArabic?"rtl":"ltr"}
  if(sourceCode){context.font="bold 7px Arial";context.fillStyle=annotation.color;context.textAlign="right";context.direction="ltr";context.fillText("("+sourceCode+")",width-padding,padding+7);context.font=fontSpec(fontSize);context.fillStyle=annotation.textColor||"#171310";context.textAlign=align;context.direction=hasArabic?"rtl":"ltr"}
  layout.lines.forEach((line,index)=>{
   const baseline=top+(index+1)*layout.lineHeight-fontSize*.18;
   context.fillText(line,textX,baseline,contentWidth);
   if(annotation.underline){const measured=context.measureText(line).width;const lineStart=align==="center"?textX-measured/2:align==="right"?textX-measured:textX;context.strokeStyle=annotation.textColor||"#171310";context.lineWidth=Math.max(.6,fontSize*.055);context.beginPath();context.moveTo(lineStart,baseline+2);context.lineTo(lineStart+measured,baseline+2);context.stroke()}
  });
  const base64=canvas.toDataURL("image/png").split(",")[1];if(!base64)return null;const binary=atob(base64),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return{bytes,height:renderHeight};
 }catch(error){if(error instanceof Error&&error.message.includes("extends beyond"))throw error;return null}
}

export async function buildAnnotatedPdfBytes(originalPdfBytes:ArrayBuffer|Uint8Array,annotations:PDFAnnotation[]):Promise<Uint8Array>{
 const pdfDoc=await PDFDocument.load(originalPdfBytes),pages=pdfDoc.getPages(),font=await pdfDoc.embedFont(StandardFonts.Helvetica);
 for(const annotation of annotations){
  const page=pages[annotation.page-1];if(!page)continue;
  const {width:pageWidth,height:pageHeight}=page.getSize(),color=parseHexToRgb(annotation.color);
  if(annotation.type==="highlight"){
   const x=annotation.x*pageWidth,w=Math.max(2,annotation.w*pageWidth),h=Math.max(2,annotation.h*pageHeight),y=pageHeight-(annotation.y+annotation.h)*pageHeight;
   page.drawRectangle({x,y:Math.max(0,y),width:w,height:h,color,opacity:.42});
  }else if(annotation.type==="underline"){
   page.drawLine({start:{x:annotation.x1*pageWidth,y:pageHeight-annotation.y1*pageHeight},end:{x:annotation.x2*pageWidth,y:pageHeight-annotation.y2*pageHeight},thickness:2,color,opacity:.9});
  }else if(annotation.type==="bracket"){
   bracketPath(page,annotation.x,annotation.y,annotation.w,annotation.h,pageWidth,pageHeight,color);
  }else if(annotation.type==="crop"){
   const left=annotation.x*pageWidth,right=(annotation.x+annotation.w)*pageWidth,top=pageHeight-annotation.y*pageHeight,bottom=pageHeight-(annotation.y+annotation.h)*pageHeight;
   const line=(x1:number,y1:number,x2:number,y2:number)=>page.drawLine({start:{x:x1,y:y1},end:{x:x2,y:y2},thickness:1.2,color,dashArray:[4,3],opacity:.9});
   line(left,top,right,top);line(right,top,right,bottom);line(right,bottom,left,bottom);line(left,bottom,left,top);
  }else if(annotation.type==="symbol"){
   symbolPath(page,annotation,pageWidth,pageHeight);
  }else if(annotation.type==="pin"){
   const cx=annotation.x*pageWidth,cy=pageHeight-annotation.y*pageHeight;
   page.drawCircle({x:cx,y:cy,size:10,color,borderColor:rgb(1,1,1),borderWidth:1.4});
   page.drawText(String(annotation.number??""),{x:cx-4.5,y:cy-3.2,size:8,font,color:rgb(1,1,1)});
  }else if(annotation.type==="image"){
   const match=new RegExp("^data:image/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$").exec(annotation.src);
   if(!match)continue;
   const binary=atob(match[2]!),imageBytes=new Uint8Array(binary.length);
   for(let i=0;i<binary.length;i++)imageBytes[i]=binary.charCodeAt(i);
   const image=match[1]==="png"?await pdfDoc.embedPng(imageBytes):await pdfDoc.embedJpg(imageBytes);
   const x=annotation.x*pageWidth,y=pageHeight-(annotation.y+annotation.h)*pageHeight;
   page.drawImage(image,{x,y,width:Math.max(8,annotation.w*pageWidth),height:Math.max(8,annotation.h*pageHeight)});
  }else if(annotation.type==="text"){
   const boxX=annotation.x*pageWidth,boxWidth=Math.max(8,annotation.w*pageWidth),boxHeight=Math.max(6,annotation.h*pageHeight),boxY=Math.max(0,pageHeight-(annotation.y+annotation.h)*pageHeight);
   const rendered=await textBoxPngBytes(annotation,boxWidth,boxHeight,pageHeight-annotation.y*pageHeight);
   if(rendered){const image=await pdfDoc.embedPng(rendered.bytes);page.drawImage(image,{x:boxX,y:pageHeight-annotation.y*pageHeight-rendered.height,width:boxWidth,height:rendered.height})}
   else{
    const opacity=Math.max(0,Math.min(1,annotation.backgroundOpacity??0));
    if(opacity>0)page.drawRectangle({x:boxX,y:boxY,width:boxWidth,height:boxHeight,color:parseHexToRgb(annotation.backgroundColor||"#fff0c8"),opacity});
    const safe=toWinAnsiSafe(annotation.text),lines=wrapText(safe,Math.max(8,Math.floor(boxWidth/5)));
    const size=Math.max(5,Math.min(48,annotation.fontSize??14)),lineHeight=size*1.25;
    lines.forEach((line,index)=>page.drawText(line,{x:boxX+(annotation.padding??0),y:boxY+boxHeight-lineHeight*(index+1),size,font,color:parseHexToRgb(annotation.textColor||"#171310")}));
   }
  }
 }
 return pdfDoc.save();
}

export async function exportAnnotatedPdf(pdfUrl:string,filename:string,annotations:PDFAnnotation[]):Promise<void>{
 const response=await fetch(pdfUrl);if(!response.ok)throw new Error("Failed to fetch PDF ("+response.status+"): "+pdfUrl);
 const original=await response.arrayBuffer(),bytes=await buildAnnotatedPdfBytes(original,annotations);
 const blob=new Blob([new Uint8Array(bytes)],{type:"application/pdf"}),url=URL.createObjectURL(blob),anchor=document.createElement("a");
 anchor.href=url;anchor.download=filename.startsWith("annotated-")?filename:"annotated-"+filename;anchor.rel="noopener";anchor.style.display="none";document.body.appendChild(anchor);anchor.click();document.body.removeChild(anchor);
 window.setTimeout(()=>URL.revokeObjectURL(url),15000);
}
