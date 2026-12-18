export type ParsedBookImport={
 title:string;
 author:string;
 language:"ar"|"en"|"auto";
 source:string;
 science:string;
 subScience:string;
 stage:string;
 edition:string;
 publisher:string;
 year:string;
 volume:string;
 sourceUrl:string;
 passages:string[];
};
type JsonRecord=Record<string,unknown>;
const asRecord=(value:unknown):JsonRecord=>value&&typeof value==="object"&&!Array.isArray(value)?value as JsonRecord:{};
const asString=(value:unknown)=>typeof value==="string"||typeof value==="number"?String(value):"";
const list=(value:unknown):unknown[]=>Array.isArray(value)?value:[];
const plainText=(value:string)=>value.includes("<")?new DOMParser().parseFromString(value,"text/html").body.textContent?.replace(/\\s+/g," ").trim()??value:value;
export function parseBookJson(raw:string,filename:string):ParsedBookImport{
 const root=asRecord(JSON.parse(raw));
 const nested=asRecord(root.book);
 const metadata=asRecord(root.metadata);
 const book={...metadata,...nested,...root};
 const title=asString(book.title)||filename.replace(/\.[^.]+$/,"");
 const authors=list(book.authors).map(author=>typeof author==="string"?author:asString(asRecord(author).name)).filter(Boolean);
 const author=asString(book.author)||authors.join("، ");
 const category=asRecord(book.category);
 const science=asString(book.science)||asString(category.name)||asString(category.title);
 const source=asString(book.source)||(Array.isArray(book.parts)?"shamela":Array.isArray(book.pages)?"turath":"user-import");
 const pages:string[]=[];
 const tocByPage=new Map(list(book.table_of_contents).map(entry=>{const item=asRecord(entry);return [asString(item.page),asString(item.title)||asString(item.content)] as [string,string]}));
 const directPassages=list(book.passages);
 if(directPassages.length){
  for(const item of directPassages){
   if(typeof item==="string"&&item.trim())pages.push(item.trim());
   else{const record=asRecord(item);const text=plainText(asString(record.text)||asString(record.content));if(text.trim())pages.push(text.trim())}
  }
 }else if(Array.isArray(book.parts)){
  for(const partValue of book.parts){
   const part=asRecord(partValue);
   const partLabel=asString(part.part)||asString(part.volume);
   for(const pageValue of list(part.pages)){
    const page=asRecord(pageValue);
    const pageNumber=asString(page.page_number)||asString(page.page)||asString(page.page_id)||asString(page.id);
    const body=plainText(asString(page.body)||asString(page.content)||asString(page.text));
    const footnote=plainText(asString(page.footnote));
    const heading=plainText(asString(page.title)||tocByPage.get(pageNumber)||"");
    const label=[partLabel?"Vol. "+partLabel:"",pageNumber?"p. "+pageNumber:""].filter(Boolean).join(" · ");
    const chunks=[label?"["+label+"]":"",heading,body,footnote?"Footnotes:\n"+footnote:""].filter(Boolean);
    if(chunks.length)pages.push(chunks.join("\n"));
   }
  }
 }else if(Array.isArray(book.pages)){
  for(const pageValue of book.pages){
   const page=asRecord(pageValue);
   const pageNumber=asString(page.page_number)||asString(page.page)||asString(page.number)||asString(page.id);
   const body=plainText(asString(page.content)||asString(page.body)||asString(page.text));
   const heading=plainText(asString(page.title)||asString(page.heading));
   const label=pageNumber?"[p. "+pageNumber+"]":"";
   const chunks=[label,heading,body].filter(Boolean);
   if(chunks.length)pages.push(chunks.join("\n"));
  }
 }else{
  const body=plainText(asString(book.content)||asString(book.text));
  if(body.trim())pages.push(body.trim());
 }
 if(!pages.length)throw new Error("The JSON file has no supported passages, pages, or book text.");
 const date=asString(book.year)||asString(book.book_date);
 const parts=list(book.parts);
 return {
  title,author,
  language:book.language==="ar"||book.language==="en"?book.language:"auto",
  source,
  science,
  subScience:asString(book.subScience)||asString(book.sub_science),
  stage:asString(book.stage),
  edition:asString(book.edition)||asString(book.printed_edition),
  publisher:asString(book.publisher),
  year:date,
  volume:asString(book.volume)||(parts.length>1?String(parts.length):""),
  sourceUrl:asString(book.sourceUrl)||asString(book.source_url)||asString(book.url),
  passages:pages
 };
}
