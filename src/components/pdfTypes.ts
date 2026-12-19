export interface PDFAnnotationMeta {
 id:string;
 page:number;
 color:string;
 noteId?:string;
 sourceKeyId?:string;
 sourceCode?:string;
 /** Meaning captured when the mark was made. */
 meaning?:PDFMarkMeaning;
 /** Kept for compatibility with backups created before the unified legend. */
 profileId?:string;
 /** Explicit graph/reference targets attached to this object. */
 links?:string[];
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
/** A non-destructive rectangular pointer to a region of the original PDF page. */
export interface PDFCropAnnotation extends PDFAnnotationMeta { type:"crop"; x:number; y:number; w:number; h:number; }
export type PDFRevisionSymbol="tick"|"square"|"arrow"|"optional-arrow"|"star"|"memorise";
export type PDFMarkMeaning={
 importance?:0|1|2|3|4|5|6|7;
 action?:"read-whole-passage"|"optional-read"|"must-revise"|"memorise"|"research"|"understand";
 label?:string;
};
/** One fixed combined legend. A square never means memorise. */
export const MARK_MEANINGS:Record<PDFRevisionSymbol,PDFMarkMeaning>={
 tick:{importance:7,action:"must-revise",label:"Must-read; highest-priority summary; never skip"},
 square:{importance:5,action:"understand",label:"Very important; read the complete numbered item"},
 arrow:{action:"read-whole-passage",label:"Read the complete paragraph or passage"},
 "optional-arrow":{importance:1,action:"optional-read",label:"Optional reading; lower priority"},
 star:{importance:1,label:"Graded importance; 1–7 stars"},
 memorise:{importance:6,action:"memorise",label:"Memorise exact wording (āyah, ḥadīth, poetry, or quotation)"}
};
export interface PDFSymbolAnnotation extends PDFAnnotationMeta { type:"symbol"; x:number; y:number; symbol:PDFRevisionSymbol; stars?:1|2|3|4|5|6|7; size?:number; arrowStars?:1|2|3; }
export interface PDFPinAnnotation extends PDFAnnotationMeta { type:"pin"; x:number; y:number; number?:number; noteId?:string; }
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
 quote?:boolean;
 textColor?:string;
 backgroundColor?:string;
 backgroundOpacity?:number;
 textAlign?:"left"|"center"|"right";
 padding?:number;
 referenceNumber?:string;
 text:string;
}
export interface PDFImageAnnotation extends PDFAnnotationMeta {
 type:"image";
 x:number;
 y:number;
 w:number;
 h:number;
 src:string;
 alt?:string;
}
export type PDFAnnotation=PDFHighlightAnnotation|PDFUnderlineAnnotation|PDFBracketAnnotation|PDFSymbolAnnotation|PDFPinAnnotation|PDFTextAnnotation|PDFImageAnnotation|PDFCropAnnotation;
type WithoutAnnotationMetadata<T> = T extends PDFAnnotationMeta ? Omit<T,"id"|"createdAt"|"updatedAt"> : never;
export type NewPDFAnnotationInput = WithoutAnnotationMetadata<PDFAnnotation>;
export interface PDFSourceKey { id:string; code:string; label:string; color:string; }
export interface PDFIndexEntry { id:string; topic:string; page:number; sourceKeyId?:string; }
/** Legacy profile fields remain optional solely so old workspace backups still load. */
export interface PDFStudyMetadata {
 sourceKeys:PDFSourceKey[];
 indexEntries:PDFIndexEntry[];
 bookmarks:number[];
 markingProfiles?:unknown[];
 activeMarkingProfileId?:string;
 nextPinNumber?:number;
}
export const EMPTY_PDF_STUDY_METADATA:PDFStudyMetadata={sourceKeys:[],indexEntries:[],bookmarks:[]};
export function formatTimestamp(seconds:number):string {
 const value=Math.max(0,Math.floor(seconds));
 return `${Math.floor(value/60)}:${String(value%60).padStart(2,"0")}`;
}
