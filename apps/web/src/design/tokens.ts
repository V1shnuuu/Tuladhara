// Design tokens: the single source for colour, type, space, radius, shadow
// and motion. Emitted as CSS custom properties by `tokensCss()`.

type ColorKey =
  | "ink"
  | "ink-muted"
  | "paper"
  | "surface"
  | "line"
  | "accent"
  | "accent-strong"
  | "accent-contrast"
  | "caution"
  | "caution-strong"
  | "danger"
  | "info"
  | "accent-tint"
  | "caution-tint"
  | "danger-tint"
  | "info-tint"
  | "neutral-tint"
  | "danger-hatch"
  | "focus"
  | "shadow";

export type Palette = Record<ColorKey, string>;

export const light: Palette = {
  ink: "#14181f",
  "ink-muted": "#5b6470",
  paper: "#faf7f2",
  surface: "#ffffff",
  line: "#e6e0d6",
  accent: "#0e7a5f",
  "accent-strong": "#0a5f4a",
  "accent-contrast": "#ffffff",
  caution: "#b7791f",
  "caution-strong": "#8a5a0b",
  danger: "#b42318",
  info: "#1d4ed8",
  "accent-tint": "#e6f2ee",
  "caution-tint": "#fbf1de",
  "danger-tint": "#fcedea",
  "info-tint": "#eaf0fd",
  "neutral-tint": "#f1ece3",
  "danger-hatch": "#f3c9c2",
  focus: "#1d4ed8",
  shadow: "#14181f",
};

export const dark: Palette = {
  ink: "#f2eee6",
  "ink-muted": "#a7afba",
  paper: "#12161c",
  surface: "#1a1f27",
  line: "#2c333d",
  accent: "#3dbe96",
  "accent-strong": "#62d0ad",
  "accent-contrast": "#0b1a15",
  caution: "#e0a54b",
  "caution-strong": "#e7b76a",
  danger: "#f07065",
  info: "#8eaef7",
  "accent-tint": "#16302a",
  "caution-tint": "#33291a",
  "danger-tint": "#3a1e1c",
  "info-tint": "#1c2640",
  "neutral-tint": "#232932",
  "danger-hatch": "#5a2925",
  focus: "#8eaef7",
  shadow: "#000000",
};

/** Soft radial glows for the ambient backdrop, tinted per theme. */
function orbs(p: Palette, alpha: { accent: string; info: string; danger: string; caution: string }): Record<string, string> {
  const glow = (hex: string, a: string) => `radial-gradient(circle, ${hex}${a} 0%, ${hex}00 70%)`;
  return {
    "orb-accent": glow(p.accent, alpha.accent),
    "orb-info": glow(p.info, alpha.info),
    "orb-danger": glow(p.danger, alpha.danger),
    "orb-caution": glow(p.caution, alpha.caution),
  };
}

export const scale = {
  "font-family-display": 'var(--font-display), "Fraunces", Georgia, serif',
  "font-family-ui": 'var(--font-ui), "Inter", system-ui, sans-serif',
  "font-family-mono": 'var(--font-mono), "JetBrains Mono", ui-monospace, monospace',
  "font-size-display": "clamp(40px, 6.4vw, 84px)",
  "font-size-h1": "clamp(30px, 4vw, 48px)",
  "font-size-h2": "clamp(22px, 2.4vw, 28px)",
  "font-size-h3": "18px",
  "space-1": "4px",
  "space-2": "8px",
  "space-3": "12px",
  "space-4": "16px",
  "space-5": "20px",
  "space-6": "24px",
  "space-8": "32px",
  "space-10": "40px",
  "space-14": "56px",
  "space-18": "72px",
  "radius-sm": "8px",
  "radius-md": "12px",
  "radius-lg": "20px",
  "radius-full": "9999px",
  "size-control": "48px",
  "size-control-lg": "56px",
  "shadow-1": "0 1px 2px #14181f0f",
  "shadow-2": "0 4px 12px #14181f14",
  ease: "cubic-bezier(0.2, 0.8, 0.2, 1)",
} as const;

/** Motion curve shared by CSS and animation code. */
export const EASE_OUT = [0.2, 0.8, 0.2, 1] as const;

function block(selector: string, vars: Record<string, string>): string {
  const body = Object.entries(vars)
    .map(([k, v]) => `  --${k}: ${v};`)
    .join("\n");
  return `${selector} {\n${body}\n}`;
}

function themeVars(p: Palette, scheme: "light" | "dark"): Record<string, string> {
  const colors = Object.fromEntries(Object.entries(p).map(([k, v]) => [`color-${k}`, v]));
  return {
    ...colors,
    ...orbs(p, scheme === "light" ? { accent: "40", info: "2a", danger: "40", caution: "3a" } : { accent: "33", info: "2a", danger: "38", caution: "30" }),
    glass: "color-mix(in srgb, var(--color-surface) 78%, transparent)",
    "shadow-3": scheme === "light" ? "0 24px 60px #14181f24" : "0 24px 60px #00000066",
  };
}

/** The stylesheet text for every token, light by default and dark under `data-theme="dark"`. */
export function tokensCss(): string {
  return [
    block(":root", { ...scale, ...themeVars(light, "light") }) + "\n:root { color-scheme: light; }",
    block('[data-theme="dark"]', themeVars(dark, "dark")) + '\n[data-theme="dark"] { color-scheme: dark; }',
  ].join("\n");
}

/** WCAG 2.x relative luminance contrast ratio between two hex colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
      number,
      number,
      number,
    ];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
