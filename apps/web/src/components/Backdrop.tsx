"use client";

import { motion, useReducedMotion } from "motion/react";

export type Mood = "calm" | "alert" | "warm" | "done";

const ORBS: Record<Mood, [string, string]> = {
  calm: ["var(--orb-accent)", "var(--orb-info)"],
  alert: ["var(--orb-danger)", "var(--orb-caution)"],
  warm: ["var(--orb-caution)", "var(--orb-accent)"],
  done: ["var(--orb-accent)", "var(--orb-caution)"],
};

/** Ambient paper, grain and two slow orbs whose colour follows the journey. */
export function Backdrop({ mood }: { mood: Mood }) {
  const reduce = useReducedMotion();
  const [a, b] = ORBS[mood];
  return (
    <div className="backdrop" aria-hidden="true">
      <motion.div
        className="backdrop__orb backdrop__orb--a"
        animate={{
          background: a,
          ...(reduce ? {} : { x: ["0%", "8%", "-4%", "0%"], y: ["0%", "6%", "10%", "0%"] }),
        }}
        transition={{
          background: { duration: 1.2 },
          x: { duration: 26, repeat: Infinity, ease: "easeInOut" },
          y: { duration: 30, repeat: Infinity, ease: "easeInOut" },
        }}
      />
      <motion.div
        className="backdrop__orb backdrop__orb--b"
        animate={{
          background: b,
          ...(reduce ? {} : { x: ["0%", "-10%", "4%", "0%"], y: ["0%", "-8%", "4%", "0%"] }),
        }}
        transition={{
          background: { duration: 1.2 },
          x: { duration: 32, repeat: Infinity, ease: "easeInOut" },
          y: { duration: 24, repeat: Infinity, ease: "easeInOut" },
        }}
      />
      <div className="backdrop__rules" />
      <div className="backdrop__grain" />
    </div>
  );
}
