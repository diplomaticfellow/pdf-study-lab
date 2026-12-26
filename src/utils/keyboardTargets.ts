/**
 * Returns true when a keyboard event originates in an editable control.
 * The focused element is checked as well because keyboard events can target
 * a nested element or a text node rather than the contenteditable root.
 */
export function isEditableKeyboardTarget(
  target: EventTarget | null,
  activeElement: Element | null = null
): boolean {
  const isEditable = (value: unknown): boolean => {
    if (!value || typeof value !== "object") return false;
    let element = value as {
      nodeType?: number;
      parentElement?: unknown;
      tagName?: string;
      isContentEditable?: boolean;
      getAttribute?: (name: string) => string | null;
      closest?: (selector: string) => unknown;
    };
    if (element.nodeType === 3 && element.parentElement && typeof element.parentElement === "object") {
      element = element.parentElement as typeof element;
    }
    const tag = String(element.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (element.isContentEditable) return true;
    const contentEditable = element.getAttribute?.("contenteditable");
    if (contentEditable !== null && contentEditable !== undefined && contentEditable.toLowerCase() !== "false") return true;
    if (element.getAttribute?.("role") === "textbox") return true;
    return Boolean(element.closest?.(
      "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], .knowledge-standalone-editor, .knowledge-note-title-input"
    ));
  };

  return isEditable(target) || isEditable(activeElement);
}
