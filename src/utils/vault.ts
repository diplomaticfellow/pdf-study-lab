export type NoteRole="rough"|"source"|"tag"|"index"|"template"|"evergreen";

export type VaultFolder={
 id:string;
 name:string;
 role?:NoteRole;
 parentId?:string;
};

export const DEFAULT_VAULT_FOLDERS:VaultFolder[]=[
 {id:"vault:rough-notes",name:"01 · Rough Notes",role:"rough"},
 {id:"vault:source-material",name:"02 · Source Material",role:"source"},
 {id:"vault:tags",name:"03 · Tags",role:"tag"},
 {id:"vault:indexes",name:"04 · Indexes",role:"index"},
 {id:"vault:templates",name:"05 · Templates",role:"template"},
 {id:"vault:main-notes",name:"06 · Main Notes",role:"evergreen"}
];

export const DEFAULT_FOLDER_BY_ROLE:Record<NoteRole,string>={
 rough:"vault:rough-notes",
 source:"vault:source-material",
 tag:"vault:tags",
 index:"vault:indexes",
 template:"vault:templates",
 evergreen:"vault:main-notes"
};

type VaultNoteLike={id:string;title:string;content:string;createdAt:number;updatedAt:number;role?:NoteRole;folderId?:string;tagIds?:string[];pinNumber?:number};
type VaultDataLike<T extends VaultNoteLike>={notes:T[];folders?:VaultFolder[]};

export function normalizeVaultData<D extends {notes:VaultNoteLike[];folders?:VaultFolder[]}>(data:D):D&{folders:VaultFolder[]}{
 const folders=[...(data.folders??[])];
 for(const standard of DEFAULT_VAULT_FOLDERS){
  if(!folders.some(folder=>folder.id===standard.id))folders.push({...standard});
 }
 const validFolderIds=new Set(folders.map(folder=>folder.id));
 const notes=data.notes.map(note=>{
  const role=note.role??(note.pinNumber?"rough":"evergreen");
  const preferred=DEFAULT_FOLDER_BY_ROLE[role];
  const folderId=note.folderId&&validFolderIds.has(note.folderId)?note.folderId:preferred;
  return {...note,role,folderId,tagIds:Array.isArray(note.tagIds)?note.tagIds:[]};
 });
 return {...data,folders,notes} as D&{folders:VaultFolder[]};
}

export function safeVaultFileName(value:string):string{
 const clean=value.normalize("NFKC").replace(/[\\/:*?"<>|\u0000-\u001f]/g,"-").replace(/\s+/g," ").replace(/^[-. ]+/g,"").replace(/[. ]+$/g,"").trim();
 return (clean||"Untitled").slice(0,120);
}

function inlineMarkdown(node:Node,resolvePointer?:(uri:string,label:string)=>string):string{
 if(node.nodeType===Node.TEXT_NODE)return node.textContent??"";
 if(node.nodeType!==Node.ELEMENT_NODE)return "";
 const element=node as HTMLElement,tag=element.tagName.toLowerCase();
 const pointerUri=element.getAttribute("data-pointer-uri");
 if(pointerUri&&element.hasAttribute("data-pointer-link")){
  const label=(element.getAttribute("label")||element.querySelector(".pointer-embed-heading")?.textContent||element.textContent||"Source").trim();
  const destination=resolvePointer?.(pointerUri,label)??pointerUri;
  return element.getAttribute("data-embed")==="true"?"![["+destination+"]]":"[["+destination+"|"+label+"]]"; 
 }
 if(tag==="br")return "  \n";
 const inner=Array.from(element.childNodes).map(child=>inlineMarkdown(child,resolvePointer)).join("");
 if(tag==="strong"||tag==="b")return "**"+inner+"**";
 if(tag==="em"||tag==="i")return "*"+inner+"*";
 if(tag==="u")return "<u>"+inner+"</u>";
 if(tag==="s"||tag==="del")return "~~"+inner+"~~";
 if(tag==="code")return "`"+inner.replace(/`/g,"\\`")+"`";
 if(tag==="a"){
  const href=element.getAttribute("href")??"";
  if(/^(note|pdf|media):\/\//.test(href)){
   const destination=resolvePointer?.(href,inner)??href;
   return "[["+destination+"|"+inner+"]]";
  }
  return href?"["+inner+"]("+href+")":inner;
 }
 if(tag==="img"){const src=element.getAttribute("src")??"";return src?"![]("+src+")":""}
 if(tag==="mark")return "=="+inner+"==";
 return inner;
}

export function htmlToMarkdown(html:string,resolvePointer?:(uri:string,label:string)=>string):string{
 if(typeof DOMParser==="undefined")return (html??"").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
 const doc=new DOMParser().parseFromString(html||"","text/html");
 const render=(node:Node):string=>{
  if(node.nodeType===Node.TEXT_NODE)return node.textContent??"";
  if(node.nodeType!==Node.ELEMENT_NODE)return "";
  const element=node as HTMLElement,tag=element.tagName.toLowerCase();
  if(element.getAttribute("data-pointer-link")==="true")return inlineMarkdown(element,resolvePointer)+"\n\n";
  const children=Array.from(element.childNodes).map(render).join("");
  if(/^h[1-6]$/.test(tag))return "#".repeat(Number(tag[1]))+" "+inlineMarkdown(element,resolvePointer).trim()+(element.dataset.blockId?" ^"+element.dataset.blockId:"")+"\n\n";
  if(tag==="p")return inlineMarkdown(element,resolvePointer).trim()+(element.dataset.blockId?" ^"+element.dataset.blockId:"")+"\n\n";
  if(tag==="blockquote")return children.trim().split("\n").map(line=>"> "+line).join("\n")+(element.dataset.blockId?" ^"+element.dataset.blockId:"")+"\n\n";
  if(tag==="ul"||tag==="ol"){
   const items=Array.from(element.children).filter(child=>child.tagName.toLowerCase()==="li");
   return items.map((item,index)=>(tag==="ol"?(index+1)+". ":"- ")+inlineMarkdown(item,resolvePointer).trim()).join("\n")+"\n\n";
  }
  if(tag==="li")return inlineMarkdown(element,resolvePointer).trim()+(element.dataset.blockId?" ^"+element.dataset.blockId:"");
  if(tag==="pre")return "```\n"+element.textContent+"\n```\n\n";
  if(tag==="hr")return "---\n\n";
  if(tag==="div")return children+"\n";
  return children;
 };
 return Array.from(doc.body.childNodes).map(render).join("").replace(/\n{3,}/g,"\n\n").trim()+"\n";
}

export function yamlQuote(value:string):string{
 return JSON.stringify(value.replace(/\r?\n/g," "));
}
