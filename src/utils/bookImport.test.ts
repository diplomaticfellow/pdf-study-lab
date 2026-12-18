import {describe,expect,it} from "vitest";
import {parseBookJson} from "./bookImport";

describe("parseBookJson",()=>{
 it("reads the documented generic passage format",()=>{
  const parsed=parseBookJson(JSON.stringify({
   title:"Usul al-Thalatha",
   author:"Muhammad ibn Abd al-Wahhab",
   language:"ar",
   science:"Aqidah",
   passages:["النص الأول","النص الثاني"]
  }),"book.json");
  expect(parsed.title).toBe("Usul al-Thalatha");
  expect(parsed.language).toBe("ar");
  expect(parsed.science).toBe("Aqidah");
  expect(parsed.passages).toEqual(["النص الأول","النص الثاني"]);
 });
 it("maps Shamela parts, page labels, authors, category, TOC and footnotes",()=>{
  const parsed=parseBookJson(JSON.stringify({
   title:"كتاب تجريبي",
   authors:[{name:"مؤلف"}],
   category:{name:"العقيدة"},
   book_date:1200,
   parts:[{part:"1",pages:[{page_number:"3",body:"متن الصفحة",footnote:"حاشية"}]}],
   table_of_contents:[{title:"باب العلم",page: "3"}]
  }),"shamela.json");
  expect(parsed.source).toBe("shamela");
  expect(parsed.author).toBe("مؤلف");
  expect(parsed.science).toBe("العقيدة");
  expect(parsed.year).toBe("1200");
  expect(parsed.passages[0]).toContain("[Vol. 1 · p. 3]");
  expect(parsed.passages[0]).toContain("باب العلم");
  expect(parsed.passages[0]).toContain("متن الصفحة");
  expect(parsed.passages[0]).toContain("Footnotes:\nحاشية");
 });
 it("maps page-based Turath JSON",()=>{
  const parsed=parseBookJson(JSON.stringify({
   title:"Turath book",
   authors:["Author"],
   pages:[{page_number:12,content:"Page twelve"}]
  }),"turath.json");
  expect(parsed.source).toBe("turath");
  expect(parsed.author).toBe("Author");
  expect(parsed.passages).toEqual(["[p. 12]\nPage twelve"]);
 });
 it("throws on JSON without readable book content",()=>{
  expect(()=>parseBookJson(JSON.stringify({title:"Empty"}),"empty.json")).toThrow(/no supported passages/i);
 });
});
