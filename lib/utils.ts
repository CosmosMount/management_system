import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// 与 globals.css 的 --text-13 保持一致，避免字号被误判为文字颜色。
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["13"] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
