/**
 * 画面全体のキー操作（j / k・1 / 2 / 3 など）を受けてよいか。
 * 文字を打っている欄と、開いている選択肢・窓の中で押されたキーは、その部品に任せる。
 */
export function isOwnedByControl(target: EventTarget | null): boolean {
  const t = target as HTMLElement | null;
  if (!t || typeof t.closest !== "function") return false;
  if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable) return true;
  return t.closest('[role="listbox"],[role="dialog"],[role="menu"]') !== null;
}
