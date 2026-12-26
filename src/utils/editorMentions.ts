export type EditorMentionKind = "pin" | "note" | "tag";

export interface EditorMentionMatch {
  kind: EditorMentionKind;
  query: string;
  start: number;
}

export function findEditorMention(beforeCursor: string): EditorMentionMatch | null {
  const candidates: EditorMentionMatch[] = [];
  const noteMatch = beforeCursor.match(/\[\[([^\]\n]*)$/u);
  const pinMatch = beforeCursor.match(/(?<![\p{L}\p{N}_])@([^@\n#]*)$/u);
  const tagMatch = beforeCursor.match(/(?<![\p{L}\p{N}_#])#([\p{L}\p{N}\p{M}_/-]*)$/u);

  if (noteMatch) candidates.push({ kind: "note", query: noteMatch[1] || "", start: beforeCursor.length - noteMatch[0].length });
  if (pinMatch) candidates.push({ kind: "pin", query: pinMatch[1] || "", start: beforeCursor.length - pinMatch[0].length });
  if (tagMatch) candidates.push({ kind: "tag", query: tagMatch[1] || "", start: beforeCursor.length - tagMatch[0].length });

  if (!candidates.length) return null;
  return candidates.reduce((latest, candidate) => candidate.start > latest.start ? candidate : latest);
}
