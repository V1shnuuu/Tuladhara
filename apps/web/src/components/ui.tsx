"use client";

import {
  animate,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  type HTMLMotionProps,
  type Variants,
} from "motion/react";
import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { EASE_OUT } from "@/design/tokens";

export const EASE = EASE_OUT;

const PATHS = {
  arrowRight: "M5 12h14M13 6l6 6-6 6",
  arrowLeft: "M19 12H5M11 6l-6 6 6 6",
  check: "M5 12.5l4.5 4.5L19 7",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  print: "M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  chevron: "M6 9l6 6 6-6",
  fingerprint:
    "M12 11v3c0 2.5-.8 4.5-2 6M8 14v-2a4 4 0 0 1 8 0v3c0 2-.4 3.8-1 5M5 12a7 7 0 0 1 14 0v2M16.5 20c.3-.8.5-1.6.6-2.5",
  qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2",
  paste: "M9 4h6v3H9zM7 5H5v16h14V5h-2",
  clock: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  alert:
    "M12 8v5M12 16.5v.5M10.3 4.2L2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  sun: "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  refund: "M9 14l-5-5 5-5M4 9h11a5 5 0 0 1 0 10h-3",
  close: "M6 6l12 12M18 6L6 18",
  info: "M12 11v6M12 7.5v.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 20,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

type ButtonProps = HTMLMotionProps<"button"> & {
  variant?: "primary" | "secondary" | "quiet" | "danger";
  size?: "md" | "lg";
  icon?: IconName;
  loading?: boolean;
  children: ReactNode;
};

export function Button({
  variant = "primary",
  size = "md",
  icon,
  loading,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <motion.button
      type="button"
      whileHover={disabled ? {} : { y: -2 }}
      whileTap={disabled ? {} : { scale: 0.97 }}
      transition={{ type: "spring", stiffness: 500, damping: 30 }}
      className={`btn btn--${variant} btn--${size} ${className ?? ""}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="btn__spinner" aria-hidden="true" /> : null}
      <span>{children}</span>
      {icon && !loading ? <Icon name={icon} size={18} /> : null}
    </motion.button>
  );
}

export function Pill({
  tone,
  children,
}: {
  tone: "accent" | "caution" | "danger" | "info" | "neutral";
  children: ReactNode;
}) {
  return (
    <motion.span
      layout
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      className={`pill pill--${tone}`}
    >
      <span className="pill__dot" aria-hidden="true" />
      {children}
    </motion.span>
  );
}

/** A number that rolls to its new value. */
export function AnimatedNumber({
  value,
  format,
  className,
}: {
  value: number;
  format: (n: number) => string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(value);
  const [text, setText] = useState(() => format(value));
  const fmt = useRef(format);
  fmt.current = format;
  useEffect(() => {
    if (reduce) {
      mv.set(value);
      setText(fmt.current(value));
      return;
    }
    const controls = animate(mv, value, {
      duration: 0.9,
      ease: EASE,
      onUpdate: (v) => setText(fmt.current(v)),
    });
    return () => controls.stop();
  }, [value, mv, reduce]);
  return <span className={`tabular ${className ?? ""}`}>{text}</span>;
}

export const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.12 } },
};

export const rise: Variants = {
  hidden: { opacity: 0, y: 24, filter: "blur(6px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.6, ease: EASE } },
};

/** Words that rise out of a mask, one after another. */
export function SplitHeadline({
  text,
  as: Tag = "h1",
  className,
  id,
}: {
  text: string;
  as?: "h1" | "h2";
  className?: string;
  id?: string;
}) {
  const words = text.split(" ");
  return (
    <Tag className={className} id={id} tabIndex={-1} aria-label={text}>
      {words.map((w, i) => (
        <Fragment key={`${w}-${i}`}>
          <span className="split__mask" aria-hidden="true">
            <motion.span
              className="split__word"
              initial={{ y: "110%" }}
              animate={{ y: "0%" }}
              transition={{ duration: 0.8, ease: EASE, delay: 0.1 + i * 0.05 }}
            >
              {w}
            </motion.span>
          </span>
          {i < words.length - 1 ? " " : null}
        </Fragment>
      ))}
    </Tag>
  );
}

export function InView({
  children,
  className,
  delay = 0,
  as = "div",
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  as?: "div" | "li";
}) {
  const ref = useRef<HTMLElement>(null);
  const seen = useInView(ref, { once: true, margin: "-10% 0px" });
  const props = {
    className,
    initial: { opacity: 0, y: 40 },
    animate: seen ? { opacity: 1, y: 0 } : {},
    transition: { duration: 0.8, ease: EASE, delay },
  };
  // A list item inside <ol>/<ul> must be an <li> for assistive technology to read the list.
  return as === "li" ? (
    <motion.li ref={ref as RefObject<HTMLLIElement>} {...props}>
      {children}
    </motion.li>
  ) : (
    <motion.div ref={ref as RefObject<HTMLDivElement>} {...props}>
      {children}
    </motion.div>
  );
}

export function Countdown({ endsAt, now, total }: { endsAt: number; now: number; total: number }) {
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const tone = left === 0 ? "danger" : left <= 10 ? "caution" : "neutral";
  const r = 9;
  const c = 2 * Math.PI * r;
  return (
    <span
      className={`countdown countdown--${tone}`}
      role="timer"
      aria-label={left === 0 ? "Quote expired" : `Quote valid for ${left} seconds`}
    >
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
        <circle cx="11" cy="11" r={r} className="countdown__track" />
        <motion.circle
          cx="11"
          cy="11"
          r={r}
          className="countdown__arc"
          strokeDasharray={c}
          animate={{ strokeDashoffset: c * (1 - left / total) }}
          transition={{ duration: 0.4, ease: "linear" }}
        />
      </svg>
      {left === 0 ? "Expired" : `${left}s`}
    </span>
  );
}
