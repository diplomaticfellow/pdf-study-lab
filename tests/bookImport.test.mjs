import test from "node:test";
import assert from "node:assert/strict";
import {parseBookJson} from "../src/utils/bookImport.ts";

test("reads the documented generic passage format",()=>{
 const parsed=parseBookJson(JSON.stringify({title:"Usul al-Thalatha",author:"Muhammad ibn Abd al-Wahhab",language:"ar",science:"Aqidah",passages:["النص الأول","النص الثاني"]}),"book.json");
 assert.equal(parsed.title,"Usul al-Thalatha");
 assert.equal(parsed.language,"ar");
 assert.equal(parsed.science,"Aqidah");
 assert.deepEqual(parsed.passages,["النص الأول","النص الثاني"]);
});

test("maps Shamela parts, page labels, authors, category, TOC and footnotes",()=>{
 const parsed=parseBookJson(JSON.stringify({title:"كتاب تجريبي",authors:[{name:"مؤلف"}],category:{name:"العقيدة"},book_date:1200,parts:[{part:"1",pages:[{page_number:"3",body:"متن الصفحة",footnote:"حاشية"}]}],table_of_contents:[{title:"باب العلم",page:"3"}]}),"shamela.json");
 assert.equal(parsed.source,"shamela");
 assert.equal(parsed.author,"مؤلف");
 assert.equal(parsed.science,"العقيدة");
 assert.equal(parsed.year,"1200");
 assert.match(parsed.passages[0],/\[Vol\. 1 · p\. 3\]/);
 assert.match(parsed.passages[0],/باب العلم/);
 assert.match(parsed.passages[0],/متن الصفحة/);
 assert.match(parsed.passages[0],/Footnotes:\nحاشية/);
});

test("maps page-based Turath JSON",()=>{
 const parsed=parseBookJson(JSON.stringify({title:"Turath book",authors:["Author"],pages:[{page_number:12,content:"Page twelve"}]}),"turath.json");
 assert.equal(parsed.source,"turath");
 assert.equal(parsed.author,"Author");
 assert.deepEqual(parsed.passages,["[p. 12]\nPage twelve"]);
});

test("rejects JSON without readable book content",()=>{
 assert.throws(()=>parseBookJson(JSON.stringify({title:"Empty"}),"empty.json"),/no supported passages/i);
});
