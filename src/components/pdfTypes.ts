export interface PDFAnnotationMeta {
 id:string; page:number; color:string; noteId?:string; lessonNumber?:number; lessonTitle?:string; lectureSeconds?:number; lectureTimestampFormatted?:string; createdAt:number; updatedAt:number;
}
export interface PDFHighlightAnnotation extends PDFAnnotationMeta { type:"highlight"; x:number; y:number; w:number; h:number; text?:string; }
export interface PDFUnderlineAnnotation extends PDFAnnotationMeta { type:"underline"; x1:number; y1:number; x2:number; y2:number; text?:string; }
export interface PDFTextAnnotation extends PDFAnnotationMeta { type:"text"; x:number; y:number; w:number; h:number; fontSize?:number; text:string; }
export type PDFAnnotation=PDFHighlightAnnotation|PDFUnderlineAnnotation|PDFTextAnnotation;
type WithoutAnnotationMetadata<T> = T extends PDFAnnotationMeta ? Omit<T,"id"|"createdAt"|"updatedAt"> : never;
export type NewPDFAnnotationInput = WithoutAnnotationMetadata<PDFAnnotation>;
export function formatTimestamp(seconds:number):string {
 const value=Math.max(0,Math.floor(seconds));
 return `${Math.floor(value/60)}:${String(value%60).padStart(2,"0")}`;
}
