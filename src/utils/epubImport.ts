import JSZip from "jszip";

export type EpubImport={title:string;author:string;language:"ar"|"en"|"auto";passages:string[]};

function normalizeZipPath(path:string){
 const stack:string[]=[];
 for(const part of path.replace(/\\/g,"/").split("/")){
  if(!part||part===".")continue;
  if(part===".."){stack.pop();continue}
  stack.push(part);
 }
 return stack.join("/");
}

export async function parseEpubFile(file:File):Promise<EpubImport>{
 const zip=await JSZip.loadAsync(file);
 const container=zip.file("META-INF/container.xml");
 if(!container)throw new Error("This EPUB is missing its container.xml file.");
 const containerXml=await container.async("string");
 const containerDoc=new DOMParser().parseFromString(containerXml,"application/xml");
 const opfPath=containerDoc.getElementsByTagName("rootfile")[0]?.getAttribute("full-path");
 if(!opfPath)throw new Error("Could not locate the EPUB package document.");
 const opfFile=zip.file(opfPath);
 if(!opfFile)throw new Error("The EPUB package document could not be read.");
 const opfXml=await opfFile.async("string");
 const opfDoc=new DOMParser().parseFromString(opfXml,"application/xml");
 const dc=(name:string)=>opfDoc.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/",name)[0]?.textContent?.trim()??"";
 const title=dc("title")||file.name.replace(/\.epub$/i,"");
 const author=dc("creator");
 const languageValue=dc("language").toLowerCase();
 const language: "ar"|"en"|"auto"=languageValue.startsWith("ar")?"ar":languageValue.startsWith("en")?"en":"auto";
 const manifest=new Map<string,string>();
 Array.from(opfDoc.getElementsByTagName("item")).forEach(item=>{
  const id=item.getAttribute("id"),href=item.getAttribute("href");
  if(id&&href)manifest.set(id,normalizeZipPath(opfPath.slice(0,opfPath.lastIndexOf("/")+1)+decodeURIComponent(href)));
 });
 const spine=Array.from(opfDoc.getElementsByTagName("itemref"));
 const passages:string[]=[];
 for(const itemref of spine){
  const idref=itemref.getAttribute("idref");
  const path=idref?manifest.get(idref):undefined;
  const chapter=path?zip.file(path):null;
  if(!chapter)continue;
  const html=await chapter.async("string");
  const doc=new DOMParser().parseFromString(html,"text/html");
  const blocks=Array.from(doc.body.querySelectorAll("h1,h2,h3,h4,p,li,blockquote"))
   .map(element=>element.textContent?.replace(/\s+/g," ").trim()??"")
   .filter(Boolean);
  if(blocks.length)passages.push(blocks.join("\n"));
 }
 if(!passages.length)throw new Error("No readable chapter text was found in this EPUB.");
 return {title,author,language,passages};
}
