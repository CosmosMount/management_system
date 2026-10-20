import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// 颜色必须走 app/globals.css 中的语义令牌（success/warning/danger/info/neutral 等）。
// violet/teal/orange 等分类色仍允许用于时间画布的类别区分。
const RAW_PALETTE_CLASS =
  "/\\b(bg|text|border|ring|outline|divide|from|to|via)-(red|blue|green|amber|yellow|emerald|sky|rose|slate|gray|zinc|neutral|stone|indigo)-[0-9]{2,3}\\b/";
const RAW_PALETTE_MESSAGE =
  "请使用语义色令牌（如 bg-warning-soft、text-danger、text-muted-foreground），不要直接使用 Tailwind 原始色板。";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["app/**/*.tsx", "components/**/*.tsx"],
    ignores: ["components/ui/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${RAW_PALETTE_CLASS}]`, message: RAW_PALETTE_MESSAGE },
        { selector: `TemplateElement[value.raw=${RAW_PALETTE_CLASS}]`, message: RAW_PALETTE_MESSAGE },
        { selector: `JSXText[value=${RAW_PALETTE_CLASS}]`, message: RAW_PALETTE_MESSAGE },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
