"use client";

import { createContext, useContext } from "react";

// 分類の表示名と並び順。papers.yaml の categories から layout.tsx が読んで渡す
export type CategoryInfo = { labels: Record<string, string>; order: string[] };

const Ctx = createContext<CategoryInfo>({ labels: {}, order: [] });

export function CategoryLabelsProvider({ value, children }: { value: CategoryInfo; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** 分類の ID → 表示名（設定に無ければ ID のまま） */
export function useCategoryLabel(): (id: string) => string {
  const { labels } = useContext(Ctx);
  return (id: string) => labels[id] ?? id;
}

export function useCategoryOrder(): string[] {
  return useContext(Ctx).order;
}
