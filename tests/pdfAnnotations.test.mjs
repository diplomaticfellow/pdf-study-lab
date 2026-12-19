import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { buildAnnotatedPdfBytes } from "../src/utils/pdfExport.ts";

const baseMeta={page:1,color:"#9A641F",createdAt:1,updatedAt:1};

test("exports the on-book mark vocabulary and transparent source-attributed text objects",async()=>{
 const original=await PDFDocument.create();
 original.addPage([595,842]);
 const originalBytes=await original.save();
 const annotated=await buildAnnotatedPdfBytes(originalBytes,[
  {...baseMeta,id:"highlight",type:"highlight",x:.1,y:.1,w:.4,h:.02},
  {...baseMeta,id:"underline",type:"underline",x1:.1,y1:.16,x2:.55,y2:.16},
  {...baseMeta,id:"bracket",type:"bracket",x:.1,y:.2,w:.45,h:.06},
  {...baseMeta,id:"tick",type:"symbol",symbol:"tick",x:.12,y:.3},
  {...baseMeta,id:"square",type:"symbol",symbol:"square",x:.2,y:.3},
  {...baseMeta,id:"arrow",type:"symbol",symbol:"arrow",x:.3,y:.3},
  {...baseMeta,id:"stars",type:"symbol",symbol:"star",stars:3,x:.4,y:.3},
  {...baseMeta,id:"text",type:"text",x:.12,y:.4,w:.4,h:.08,text:"A researched margin note",fontSize:9,bold:true,italic:true,textColor:"#171310",backgroundOpacity:0,sourceCode:"A"}
 ]);
 const reopened=await PDFDocument.load(annotated);
 assert.equal(reopened.getPageCount(),1);
 assert.ok(annotated.length>originalBytes.length);
});

test("allows a compact text overlay with a numbered reference and no background",async()=>{
 const original=await PDFDocument.create();
 original.addPage([595,842]);
 const originalBytes=await original.save();
 const annotated=await buildAnnotatedPdfBytes(originalBytes,[
  {...baseMeta,id:"margin",type:"text",x:.72,y:.22,w:.08,h:.035,text:"Ṣaḥīḥ",fontSize:6,textColor:"#590810",backgroundOpacity:0,referenceNumber:"1",sourceCode:"J"}
 ]);
 const reopened=await PDFDocument.load(annotated);
 assert.equal(reopened.getPageCount(),1);
});
