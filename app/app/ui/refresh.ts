/** 再読込の結果を一言で。増えた件数と、状態が変わった件数（Discord からの取り込みなど） */
export function refreshMessage<T extends { id: string; status: string }>(next: T[], before: Map<string, string>): string {
  const added = next.filter((x) => !before.has(x.id)).length;
  const changed = next.filter((x) => before.has(x.id) && before.get(x.id) !== x.status).length;
  const parts = [added ? `${added}件増えました` : null, changed ? `${changed}件の状態が変わりました` : null].filter(Boolean);
  return parts.length ? parts.join("・") : "変わりはありません";
}
