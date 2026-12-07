import { describe, expect, it } from "vitest";
import { contrast, dark, light, tokensCss } from "./tokens";

describe("design tokens", () => {
  it("define the same colour roles in both themes", () => {
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  });

  it.each([
    ["light", light],
    ["dark", dark],
  ] as const)("%s text meets WCAG AA on paper and surface", (_, p) => {
    for (const bg of [p.paper, p.surface]) {
      expect(contrast(p.ink, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["ink-muted"], bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.danger, bg)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(p["accent-contrast"], p.accent)).toBeGreaterThanOrEqual(4.5);
  });

  it("emits every token as a custom property", () => {
    const css = tokensCss();
    expect(css).toContain("--color-accent: #0e7a5f;");
    expect(css).toContain('[data-theme="dark"]');
    expect(css).toContain("--space-6: 24px;");
  });
});
