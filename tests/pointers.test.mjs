import test from "node:test";
import assert from "node:assert/strict";
import {
 notePointer,pdfPagePointer,pdfSelectionPointer,pdfRectPointer,mediaPointer,
 parsePointer,pointerLabel,buildBacklinkIndex,uniqueReferences,extractPointerTokens
} from "../src/utils/pointers.ts";

test("note and block pointers round-trip with encoded identifiers",()=>{
 const uri=notePointer("note with spaces","block:42 / Arabic");
 assert.equal(uri,"note://note%20with%20spaces#^block%3A42%20%2F%20Arabic");
 assert.deepEqual(parsePointer(uri),{scheme:"note",noteId:"note with spaces",blockId:"block:42 / Arabic"});
});

test("PDF page and text-selection pointers round-trip",()=>{
 assert.deepEqual(parsePointer(pdfPagePointer("book.pdf",0)),{scheme:"pdf",pdfId:"book.pdf",page:1});
 const uri=pdfSelectionPointer("local:scan 1",4,150,20);
 assert.deepEqual(parsePointer(uri),{scheme:"pdf",pdfId:"local:scan 1",page:4,start:20,end:150});
 assert.equal(pointerLabel(parsePointer(uri)),"PDF quote · p. 4");
});

test("PDF rectangular pointers use percentage coordinates and clamp safely",()=>{
 const uri=pdfRectPointer("usul.pdf",12,{x:12.34567,y:-4,width:130,height:18.8888},"crop-1");
 assert.match(uri,/page=12/);
 const pointer=parsePointer(uri);
 assert.equal(pointer?.scheme,"pdf");
 assert.ok(pointer&&"rect"in pointer&&pointer.rect);
 if(!pointer||pointer.scheme!=="pdf"||!("rect"in pointer))throw new Error("Expected PDF rect pointer");
 assert.deepEqual(pointer.rect,{x:12.346,y:0,width:100,height:18.889});
 assert.equal(pointer.annotationId,"crop-1");
});

test("media timestamp pointers round-trip",()=>{
 const uri=mediaPointer("lecture-1",123.4567);
 assert.deepEqual(parsePointer(uri),{scheme:"media",mediaId:"lecture-1",seconds:123.457});
 assert.equal(pointerLabel(parsePointer(uri)),"Media · 123s");
});

test("invalid pointers are rejected",()=>{
 assert.equal(parsePointer("https://example.com"),null);
 assert.equal(parsePointer("pdf://book#rect=1,2,3"),null);
 assert.equal(parsePointer("media://audio#t=NaN"),null);
});

test("wikilink and embed tokens resolve to the same pointer",()=>{
 const uri=pdfSelectionPointer("book.pdf",2,10,25);
 assert.deepEqual(extractPointerTokens("Quote [[ "+uri+" ]] ![["+uri+"]]"),[uri]);
});

test("backlinks derive from one unique source-target edge list",()=>{
 const refs=uniqueReferences([
  {source:"note://a",target:"pdf://b#page=2",createdAt:1},
  {source:"note://a",target:"pdf://b#page=2",createdAt:2},
  {source:"note://c",target:"pdf://b#page=2",createdAt:3},
  {source:"note://c",target:"note://c",createdAt:4}
 ]);
 assert.equal(refs.length,2);
 const backlinks=buildBacklinkIndex(refs);
 assert.deepEqual(backlinks["pdf://b#page=2"],["note://a","note://c"]);
});
