import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** クラス名をつなぎ、Tailwind のぶつかるクラスは後ろを優先する（shadcn/ui と同じ） */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
