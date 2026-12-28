import React from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  random,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export const FONT =
  '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
export const AMBER = "#FFB547";
export const INK = "#14202b";

export const clamp = {
  extrapolateLeft: "clamp",
  extrapolateRight: "clamp",
} as const;

export const ease = Easing.bezier(0.65, 0, 0.35, 1);
export const easeOut = Easing.bezier(0.16, 1, 0.3, 1);

/** Eased keyframes: kf(frame, [[0, a], [30, b]]) */
export const kf = (
  frame: number,
  keys: [number, number][],
  easing: (n: number) => number = ease,
) =>
  interpolate(
    frame,
    keys.map((k) => k[0]),
    keys.map((k) => k[1]),
    { ...clamp, easing },
  );

export const useSpring = (delay = 0, damping = 14, stiffness = 120) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({
    frame: frame - delay,
    fps,
    config: { damping, stiffness, mass: 0.8 },
  });
};

export const Background: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill
      style={{
        background: "linear-gradient(160deg, #2bb6ec 0%, #1279c4 100%)",
        overflow: "hidden",
      }}
    >
      {/* dot grid drifting slowly: the far parallax layer */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "radial-gradient(rgba(255,255,255,.16) 2px, transparent 2.5px)",
          backgroundSize: "56px 56px",
          backgroundPosition: `${-frame * 0.6}px ${-frame * 0.3}px`,
          maskImage:
            "linear-gradient(200deg, transparent 20%, black 85%, black)",
        }}
      />
      {[0, 1, 2].map((i) => {
        const size = [900, 700, 520][i];
        const x = [-250, 1300, 700][i] + Math.sin(frame / 90 + i * 2) * 120;
        const y = [-350, 500, 750][i] + Math.cos(frame / 110 + i) * 90;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: size,
              height: size,
              borderRadius: "50%",
              background: `radial-gradient(circle, ${
                i === 1 ? "rgba(6,38,82,.42)" : "rgba(160,235,255,.30)"
              } 0%, transparent 68%)`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

/** Headline whose words spring up one after another. */
export const Words: React.FC<{
  text: string;
  delay?: number;
  size: number;
  color?: string;
  weight?: number;
}> = ({ text, delay = 0, size, color = "#fff", weight = 700 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        gap: size * 0.26,
        fontFamily: FONT,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: "-0.025em",
        lineHeight: 1.14,
        color,
        whiteSpace: "nowrap",
        textShadow: "0 6px 30px rgba(6,35,70,.28)",
      }}
    >
      {text.split(" ").map((w, i) => {
        const p = spring({
          frame: frame - delay - i * 3,
          fps,
          config: { damping: 13, stiffness: 130, mass: 0.7 },
        });
        return (
          <span
            key={i}
            style={{
              display: "inline-block",
              translate: `0 ${(1 - p) * size * 0.8}px`,
              opacity: Math.min(1, p * 1.6),
            }}
          >
            {w}
          </span>
        );
      })}
    </div>
  );
};

/** Dark caption pill for the busy product shots. Visible between `from` and `to`. */
export const Caption: React.FC<{
  text: string;
  note?: string;
  from: number;
  to: number;
  left?: number;
  top?: number;
  size?: number;
}> = ({ text, note, from, to, left, top = 100, size = 72 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (frame < from || frame > to) return null;
  const p = spring({
    frame: frame - from,
    fps,
    config: { damping: 16, stiffness: 140 },
  });
  const out = interpolate(frame, [to - 6, to], [1, 0], clamp);
  return (
    <div
      style={{
        position: "absolute",
        left: left ?? 0,
        right: left === undefined ? 0 : undefined,
        top,
        display: "flex",
        flexDirection: "column",
        alignItems: left === undefined ? "center" : "flex-start",
        gap: 14,
        fontFamily: FONT,
        color: "#fff",
        opacity: Math.min(1, p * 1.5) * out,
        translate: `0 ${(1 - p) * -40}px`,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 24,
          background: "rgba(16,24,34,.95)",
          borderRadius: 26,
          padding: "20px 38px",
          fontSize: size,
          fontWeight: 700,
          letterSpacing: "-0.015em",
          boxShadow: "0 20px 50px rgba(5,30,60,.4)",
          whiteSpace: "nowrap",
        }}
      >
        <span
          style={{ width: 14, height: 52, borderRadius: 7, background: AMBER }}
        />
        {text}
      </div>
      {note ? (
        <div
          style={{
            background: "rgba(16,24,34,.82)",
            borderRadius: 16,
            padding: "10px 24px",
            fontSize: 48,
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}
        >
          {note}
        </div>
      ) : null}
    </div>
  );
};

export const Cursor: React.FC<{
  x: number;
  y: number;
  clicks: number[];
  size?: number;
}> = ({ x, y, clicks, size = 46 }) => {
  const frame = useCurrentFrame();
  const click = clicks.find((c) => frame >= c - 3 && frame < c + 14);
  const press =
    click === undefined
      ? 1
      : interpolate(frame, [click - 3, click, click + 5], [1, 0.8, 1], clamp);
  return (
    <>
      {click !== undefined && frame >= click ? (
        <div
          style={{
            position: "absolute",
            left: x - 50,
            top: y - 50,
            width: 100,
            height: 100,
            borderRadius: "50%",
            border: `6px solid ${AMBER}`,
            scale: String(interpolate(frame, [click, click + 14], [0.2, 1.2], { ...clamp, easing: easeOut })),
            opacity: interpolate(frame, [click, click + 14], [1, 0], clamp),
          }}
        />
      ) : null}
      <svg
        viewBox="0 0 26 34"
        width={size}
        height={size * 1.3}
        style={{
          position: "absolute",
          left: x - 3,
          top: y - 3,
          scale: String(press),
          transformOrigin: "4px 4px",
          filter: "drop-shadow(0 6px 8px rgba(0,0,0,.45))",
        }}
      >
        <path
          d="M2 2 L2 28 L9 21 L14 32 L19 30 L14 19 L24 19 Z"
          fill="#fff"
          stroke="#111"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
    </>
  );
};

/** Our own procedural "film": a glowing orb, flowing ribbons and speed streaks. */
export const Film: React.FC<{ t: number; id: string }> = ({ t, id }) => {
  const ribbon = (i: number) => {
    const pts: string[] = [];
    for (let x = -40; x <= 1640; x += 40) {
      const y =
        520 +
        i * 85 +
        Math.sin(x / (230 - i * 18) + t / (16 - i * 2) + i * 1.7) * (90 - i * 8) +
        Math.sin(x / 91 - t / 23 + i) * 24;
      pts.push(`${x},${y.toFixed(1)}`);
    }
    return `M${pts.join(" L")} L1640,940 L-40,940 Z`;
  };
  const colors = ["#0f5d6e", "#12808a", "#e0694a", "#c9473f", "#1a1f3d"];
  return (
    <svg
      viewBox="0 0 1600 900"
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid slice"
      style={{ display: "block" }}
    >
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#0b1030" />
          <stop offset="1" stopColor="#1d4a68" />
        </linearGradient>
        <radialGradient id={`${id}-glow`}>
          <stop offset="0" stopColor="#ffd9a0" stopOpacity="0.95" />
          <stop offset="0.35" stopColor="#ff9d55" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ff9d55" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="1600" height="900" fill={`url(#${id}-sky)`} />
      <g transform={`translate(${1050 + Math.sin(t / 40) * 60} ${390 - Math.min(t, 500) * 0.12})`}>
        <circle r="420" fill={`url(#${id}-glow)`} />
        <circle r="132" fill="#ffe2b0" />
        {[190, 250, 320].map((r, i) => (
          <ellipse
            key={r}
            rx={r}
            ry={r * 0.3}
            fill="none"
            stroke="#fff"
            strokeOpacity={0.22 - i * 0.05}
            strokeWidth="3"
            strokeDasharray="90 60"
            strokeDashoffset={t * (6 - i)}
            transform={`rotate(${-18 + i * 6})`}
          />
        ))}
      </g>
      {new Array(46).fill(0).map((_, i) => {
        const speed = 8 + random(`s${i}`) * 26;
        const len = 20 + speed * 4;
        const x =
          1700 - ((random(`x${i}`) * 1900 + t * speed) % 1900);
        return (
          <rect
            key={i}
            x={x}
            y={random(`y${i}`) * 520}
            width={len}
            height={2 + random(`h${i}`) * 3}
            rx="2"
            fill="#cfeaff"
            opacity={0.18 + random(`o${i}`) * 0.5}
          />
        );
      })}
      {[0, 1, 2, 3, 4].map((i) => (
        <path key={i} d={ribbon(i)} fill={colors[i]} opacity={0.94} />
      ))}
    </svg>
  );
};

export const Icon: React.FC<{ size: number; lines?: number }> = ({
  size,
  lines = 1,
}) => (
  <svg viewBox="0 0 128 128" width={size} height={size} style={{ flex: "none" }}>
    <defs>
      <linearGradient id="icon-g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#34C3F2" />
        <stop offset="1" stopColor="#1490D8" />
      </linearGradient>
    </defs>
    <rect width="128" height="128" rx="30" fill="url(#icon-g)" />
    <rect x="14" y="22" width="100" height="70" rx="12" fill={INK} />
    <rect x="48" y="99" width="32" height="8" rx="4" fill={INK} />
    <path
      d="M64 43 L88 57 L64 71 Z"
      fill="#fff"
      stroke="#fff"
      strokeWidth="7"
      strokeLinejoin="round"
    />
    <path
      d="M30 48 H50 M24 57 H48 M30 66 H50"
      stroke={AMBER}
      strokeWidth="6"
      strokeLinecap="round"
      strokeDasharray="30"
      strokeDashoffset={30 * (1 - lines)}
    />
  </svg>
);
