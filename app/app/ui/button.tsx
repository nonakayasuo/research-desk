import { Slot } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./cn";

/**
 * 画面のボタンはすべてここから作る（shadcn/ui の Button と同じ形）。
 * 角丸はピル型にそろえ、色は globals.css のトークンだけを使う。
 */
export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border font-semibold whitespace-nowrap no-underline transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        /** 主な操作（採用・読了にする・保存） */
        primary: "border-accent bg-accent font-bold text-on-accent hover:bg-accent-hover hover:text-on-accent",
        /** 道具（再読込・設定・画像にする） */
        outline: "border-border bg-surface text-ink2 hover:border-accent hover:text-accent",
        /** 押したままの道具（開いている設定など） */
        active: "border-accent bg-accent text-on-accent hover:bg-accent-hover hover:text-on-accent",
        /** 取り消しの重い操作（却下） */
        danger: "border-ink3 bg-transparent text-ink2 hover:border-danger hover:text-danger",
        /** 戻す操作（採用に戻す） */
        secondary: "border-ink3 bg-transparent text-ink2 hover:border-accent hover:text-accent",
        /** 文字だけ（保留して次へ・条件をクリア） */
        text: "border-transparent bg-transparent font-normal text-ink3 hover:text-accent hover:underline",
      },
      size: {
        sm: "min-h-9 px-3.5 text-[0.82rem]",
        md: "min-h-10 px-4 text-[0.86rem]",
        lg: "min-h-11 px-6 text-[0.95rem]",
      },
    },
    compoundVariants: [{ variant: "text", class: "px-2" }],
    defaultVariants: { variant: "outline", size: "sm" },
  },
);

export type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild = false, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      // asChild のときは中の要素（Link など）に type を付けない
      type={asChild ? undefined : (type ?? "button")}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
