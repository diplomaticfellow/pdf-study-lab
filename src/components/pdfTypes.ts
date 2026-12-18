export interface PDFAnnotationMeta {
 id:string;
 page:number;
 color:string;
 noteId?:string;
 sourceKeyId?:string;
 sourceCode?:string;
 lessonNumber?:number;
 lessonTitle?:string;
 lectureSeconds?:number;
 lectureTimestampFormatted?:string;
 createdAt:number;
 updatedAt:number;
}
export interface PDFHighlightAnnotation extends PDFAnnotationMeta { type:"highlight"; x:number; y:number; w:number; h:number; text?:string; }
export interface PDFUnderlineAnnotation extends PDFAnnotationMeta { type:"underline"; x1:number; y1:number; x2:number; y2:number; text?:string; }
export interface PDFBracketAnnotation extends PDFAnnotationMeta { type:"bracket"; x:number; y:number; w:number; h:number; }
export type PDFRevisionSymbol="tick"|"square"|"arrow"|"star";
export interface PDFSymbolAnnotation extends PDFAnnotationMeta { type:"symbol"; x:number; y:number; symbol:PDFRevisionSymbol; stars?:1|2|3; }
export interface PDFTextAnnotation extends PDFAnnotationMeta {
 type:"text";
 x:number;
 y:number;
 w:number;
 h:number;
 fontSize?:number;
 fontFamily?:"auto"|"sans"|"serif"|"arabic";
 bold?:boolean;
 italic?:boolean;
 underline?:boolean;
 textColor?:string;
 backgroundColor?:string;
 backgroundOpacity?:number;
 textAlign?:"left"|"center"|"right";
 padding?:number;
 referenceNumber?:string;
 text:string;
}
export type PDFAnnotation=PDFHighlightAnnotation|PDFUnderlineAnnotation|PDFBracketAnnotation|PDFSymbolAnnotation|PDFTextAnnotation;
type WithoutAnnotationMetadata<T> = T extends PDFAnnotationMeta ? Omit<T,"id"|"createdAt"|"updatedAt"> : never;
export type NewPDFAnnotationInput = WithoutAnnotationMetadata<PDFAnnotation>;
export interface PDFSourceKey { id:string; code:string; label:string; color:string; }
export interface PDFIndexEntry { id:string; topic:string; page:number; sourceKeyId?:string; }
export interface PDFStudyMetadata { sourceKeys:PDFSourceKey[]; indexEntries:PDFIndexEntry[]; bookmarks:number[]; }
export const EMPTY_PDF_STUDY_METADATA:PDFStudyMetadata={sourceKeys:[],indexEntries:[],bookmarks:[]};
export function formatTimestamp(seconds:number):string {
 const value=Math.max(0,Math.floor(seconds));
 return `${Math.floor(value/60)}:${String(value%60).padStart(2,"0")}`;
}
