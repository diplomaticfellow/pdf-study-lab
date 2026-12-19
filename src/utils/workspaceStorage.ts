export type WorkspacePayload={books:unknown[];notes:unknown[]};
export type StoredLocalPDF={id:string;name:string;blob:Blob;originalBlob?:Blob;addedAt:number};
const DB_NAME="study-lab-workspace";
const DB_VERSION=2;
const STORE="documents";
const PDF_STORE="pdfs";
const KEY="workspace";
const LEGACY_KEY="pdf-study-lab:workspace:v1";
function openDatabase():Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{
  if(typeof indexedDB==="undefined"){reject(new Error("IndexedDB unavailable"));return}
  const request=indexedDB.open(DB_NAME,DB_VERSION);
  request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE);if(!db.objectStoreNames.contains(PDF_STORE))db.createObjectStore(PDF_STORE,{keyPath:"id"})};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error??new Error("Unable to open workspace database"));
 });
}
export async function loadWorkspace<T extends WorkspacePayload>():Promise<T>{
 try{
  const db=await openDatabase();
  const value=await new Promise<T|undefined>((resolve,reject)=>{
   const tx=db.transaction(STORE,"readonly");
   const request=tx.objectStore(STORE).get(KEY);
   request.onsuccess=()=>resolve(request.result as T|undefined);
   request.onerror=()=>reject(request.error);
  });
  db.close();
  if(value)return value;
 }catch(error){console.warn("IndexedDB unavailable; falling back to localStorage.",error)}
 try{
  const legacy=localStorage.getItem(LEGACY_KEY);
  if(legacy){const parsed=JSON.parse(legacy) as T;await saveWorkspace(parsed);return parsed}
 }catch(error){console.warn("Could not migrate the previous local workspace.",error)}
 return {books:[],notes:[]} as unknown as T;
}
export async function saveWorkspace<T extends WorkspacePayload>(value:T):Promise<void>{
 try{
  const db=await openDatabase();
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction(STORE,"readwrite");
   tx.objectStore(STORE).put(value,KEY);
   tx.oncomplete=()=>resolve();
   tx.onerror=()=>reject(tx.error??new Error("Workspace save failed"));
   tx.onabort=()=>reject(tx.error??new Error("Workspace save aborted"));
  });
  db.close();
 }catch(error){
  console.warn("Workspace save failed; preserving the text workspace in localStorage.",error);
  try{localStorage.setItem(LEGACY_KEY,JSON.stringify(value))}catch(storageError){console.error("Workspace could not be persisted.",storageError)}
 }
}
export async function loadLocalPDFs():Promise<StoredLocalPDF[]>{
 const db=await openDatabase();
 try{return await new Promise((resolve,reject)=>{const tx=db.transaction(PDF_STORE,"readonly");const request=tx.objectStore(PDF_STORE).getAll();request.onsuccess=()=>resolve((request.result??[]) as StoredLocalPDF[]);request.onerror=()=>reject(request.error)})}
 finally{db.close()}
}
export async function saveLocalPDF(pdf:StoredLocalPDF):Promise<void>{
 const db=await openDatabase();
 try{await new Promise<void>((resolve,reject)=>{const tx=db.transaction(PDF_STORE,"readwrite");tx.objectStore(PDF_STORE).put(pdf);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error??new Error("PDF save failed"));tx.onabort=()=>reject(tx.error??new Error("PDF save aborted"))})}
 finally{db.close()}
}
export async function deleteLocalPDF(id:string):Promise<void>{
 const db=await openDatabase();
 try{await new Promise<void>((resolve,reject)=>{const tx=db.transaction(PDF_STORE,"readwrite");tx.objectStore(PDF_STORE).delete(id);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error??new Error("PDF deletion failed"))})}
 finally{db.close()}
}
