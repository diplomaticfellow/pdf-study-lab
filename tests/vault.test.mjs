import test from "node:test";
import assert from "node:assert/strict";
import {DEFAULT_VAULT_FOLDERS,normalizeVaultData,safeVaultFileName,yamlQuote} from "../src/utils/vault.ts";

test("a legacy workspace receives the six standard vault folders and note placement",()=>{
 const normalized=normalizeVaultData({books:[],notes:[
  {id:"n1",title:"Old note",content:"",createdAt:1,updatedAt:1},
  {id:"n2",title:"PDF margin note",content:"",createdAt:1,updatedAt:1,pinNumber:3}
 ]});
 assert.deepEqual(normalized.folders.map(folder=>folder.id),DEFAULT_VAULT_FOLDERS.map(folder=>folder.id));
 assert.equal(normalized.notes[0].role,"evergreen");
 assert.equal(normalized.notes[0].folderId,"vault:main-notes");
 assert.equal(normalized.notes[1].role,"rough");
 assert.equal(normalized.notes[1].folderId,"vault:rough-notes");
 assert.deepEqual(normalized.notes[0].tagIds,[]);
});

test("vault metadata preserves user folders and valid note locations",()=>{
 const normalized=normalizeVaultData({books:[],folders:[{id:"custom",name:"Personal"}],notes:[
  {id:"n1",title:"Idea",content:"",createdAt:1,updatedAt:1,folderId:"custom",role:"evergreen",tagIds:["t1"]}
 ]});
 assert.equal(normalized.notes[0].folderId,"custom");
 assert.deepEqual(normalized.notes[0].tagIds,["t1"]);
 assert.ok(normalized.folders.some(folder=>folder.id==="vault:templates"));
});

test("vault filenames are portable and YAML strings are quoted safely",()=>{
 assert.equal(safeVaultFileName("../bad:name?.md"),"..-bad-name-.md");
 assert.equal(safeVaultFileName("  "), "Untitled");
 assert.equal(yamlQuote("Arabic: درس\nNew line"),"\"Arabic: درس New line\"");
});
