import assert from "node:assert/strict";
import test from "node:test";
import { cn } from "../lib/utils";

test("13px 字号与按钮前景色独立合并，后续字号和颜色仍可分别覆盖", () => {
  assert.equal(cn("text-sm text-primary-foreground", "text-13"), "text-primary-foreground text-13");
  assert.equal(cn("text-13 text-primary-foreground", "text-base"), "text-primary-foreground text-base");
  assert.equal(cn("text-13 text-primary-foreground", "text-danger"), "text-13 text-danger");
});

test("响应式和悬停字号保留前景色，字号行高简写仍按字号覆盖", () => {
  assert.equal(cn("md:text-sm md:text-primary-foreground", "md:text-13"), "md:text-primary-foreground md:text-13");
  assert.equal(cn("hover:text-sm hover:text-primary-foreground", "hover:text-13"), "hover:text-primary-foreground hover:text-13");
  assert.equal(cn("leading-6 text-primary-foreground", "text-13/5"), "text-primary-foreground text-13/5");
});
