import React from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  AMBER,
  Caption,
  Cursor,
  FONT,
  Film,
  INK,
  Icon,
  Words,
  clamp,
  easeOut,
  kf,
  useSpring,
} from "./parts";
import rects from "./rects.json";
import { Lang, STRINGS } from "./strings";

export const Hook: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const s = STRINGS[lang];
  const card = useSpring(16, 15, 70);
  return (
    <AbsoluteFill>
      {/* a film card arcs across the lower third: the story in one gesture */}
      <div
        style={{
          position: "absolute",
          left: interpolate(card, [0, 1], [-640, 700]) + frame * 1.2,
          top: 720 - Math.sin(Math.min(1, card) * Math.PI) * 90,
          width: 520,
          height: 292,
          borderRadius: 24,
          overflow: "hidden",
          rotate: `${interpolate(card, [0, 1], [-20, -4])}deg`,
          border: `12px solid #121317`,
          boxShadow: "0 50px 100px rgba(3,20,45,.55)",
        }}
      >
        <Film t={frame * 1.5} id="hook" />
      </div>
      <AbsoluteFill
        style={{
          alignItems: "center",
          paddingTop: 280,
          gap: 16,
          scale: String(1 + frame * 0.0008),
        }}
      >
        <Words text={s.hook1} size={132} delay={2} />
        <Words text={s.hook2} size={132} delay={16} color={INK} weight={800} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

type Sized = Record<string, { w: number; h: number }>;

const cardStyle: React.CSSProperties = {
  position: "absolute",
  borderRadius: 28,
  overflow: "hidden",
  background: "#131416",
  boxShadow: "0 60px 130px rgba(3,20,45,.55)",
};

export const Setup: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const s = STRINGS[lang];
  const sizes = rects as unknown as Sized;
  const finderIn = useSpring(2, 15, 100);
  const wizIn = useSpring(54, 16, 100);
  const away = kf(frame, [[52, 0], [74, 1]]);

  const fw = 1240;
  const finder = sizes[`${lang}-finder`] as { w: number; h: number; pick: { x: number; y: number; w: number; h: number } };
  const fh = (fw * finder.h) / finder.w;
  const pickX = (1920 - fw) / 2 + ((finder.pick.x + finder.pick.w / 2) * fw) / finder.w;
  const pickY = 270 + ((finder.pick.y + finder.pick.h * 0.6) * fw) / finder.w;
  const step = frame < 84 ? 1 : frame < 104 ? 2 : frame < 124 ? 3 : 4;
  const ww = 780; // the tallest step still fits under the caption
  const stepH = (n: number) => (ww * sizes[`${lang}-wizard-${n}`].h) / sizes[`${lang}-wizard-${n}`].w;
  const wh = kf(frame, [[84, stepH(1)], [90, stepH(2)], [104, stepH(2)], [110, stepH(3)], [124, stepH(3)], [130, stepH(4)]], easeOut);

  return (
    <AbsoluteFill style={{ perspective: 2000 }}>
      <div
        style={{
          ...cardStyle,
          left: (1920 - fw) / 2,
          top: 270,
          width: fw,
          height: fh,
          translate: `${-away * 1900}px ${(1 - finderIn) * 500}px`,
          scale: String(1 + frame * 0.0009),
          transform: `rotateY(${(1 - finderIn) * 20 + away * 30}deg)`,
        }}
      >
        <Img src={staticFile(`ui/${lang}-finder.png`)} style={{ display: "block", width: fw }} />
      </div>
      {frame >= 12 && frame < 52 ? (
        <Cursor
          x={kf(frame, [[14, 1700], [36, pickX]])}
          y={kf(frame, [[14, 1010], [36, pickY]])}
          clicks={[41]}
        />
      ) : null}
      {frame >= 52 ? (
        <div
          style={{
            ...cardStyle,
            left: (1920 - ww) / 2,
            top: Math.max(235, 640 - wh / 2),
            width: ww,
            height: wh,
            translate: `${(1 - wizIn) * 1500}px 0`,
            transform: `rotateY(${(1 - wizIn) * -30}deg)`,
          }}
        >
          <Img
            src={staticFile(`ui/${lang}-wizard-${step}.png`)}
            style={{ display: "block", width: ww }}
          />
        </div>
      ) : null}
      <Caption text={s.scanTitle} from={4} to={58} />
      <Caption text={s.guideTitle} from={60} to={200} />
    </AbsoluteFill>
  );
};

const Key: React.FC<{ label: string; press: number; amber?: boolean; delay: number }> = ({
  label,
  press,
  amber,
  delay,
}) => {
  const frame = useCurrentFrame();
  const p = useSpring(delay, 12, 140);
  const down = interpolate(frame, [press - 3, press, press + 8], [0, 1, 0], clamp);
  return (
    <div
      style={{
        minWidth: 108,
        height: 104,
        padding: "0 24px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 20,
        fontSize: 46,
        fontWeight: 700,
        color: amber ? "#231703" : "#fff",
        background: amber ? AMBER : "#222427",
        boxShadow: `0 ${14 - down * 11}px 0 ${amber ? "#b9791c" : "#08090b"}`,
        translate: `0 ${down * 11 + (1 - p) * 90}px`,
        opacity: Math.min(1, p * 1.5),
      }}
    >
      {label}
    </div>
  );
};

export const Claims: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const s = STRINGS[lang];
  const note = useSpring(20);
  const panel = useSpring(28, 15, 90);
  const group = (keys: React.ReactNode, label: string) => (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 36 }}>
      <div style={{ display: "flex", gap: 14 }}>{keys}</div>
      <div style={{ fontSize: 54, fontWeight: 600 }}>{label}</div>
    </div>
  );
  return (
    <AbsoluteFill style={{ fontFamily: FONT, color: "#fff", alignItems: "center" }}>
      <AbsoluteFill style={{ alignItems: "center", paddingTop: 100, scale: String(1 + frame * 0.0006) }}>
        <Words text={s.claim1} size={112} delay={2} />
        <Words text={s.claim2} size={124} delay={10} color={INK} weight={800} />
        <div
          style={{
            marginTop: 14,
            fontSize: 56,
            fontWeight: 600,
            opacity: note,
            translate: `0 ${(1 - note) * 30}px`,
          }}
        >
          {s.claimNote}
        </div>
      </AbsoluteFill>
      <div
        style={{
          position: "absolute",
          top: 540,
          width: 1500,
          height: 440,
          borderRadius: 40,
          background: "rgba(16,24,34,.94)",
          boxShadow: "0 60px 130px rgba(3,20,45,.5)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 44,
          translate: `0 ${(1 - panel) * 600}px`,
        }}
      >
        <div style={{ display: "flex", gap: 110 }}>
          {group(
            <>
              <Key label="Alt" delay={32} press={52} />
              <Key label="Shift" delay={34} press={52} />
              <Key label="P" delay={36} press={52} amber />
            </>,
            s.keyPlay,
          )}
          {group(
            <>
              <Key label="Alt" delay={36} press={66} />
              <Key label="Shift" delay={38} press={66} />
              <Key label="←" delay={40} press={66} amber />
              <Key label="→" delay={42} press={76} amber />
            </>,
            s.keySeek,
          )}
        </div>
        <div style={{ fontSize: 48, color: "#b9c4d0" }}>{s.anyTab}</div>
      </div>
    </AbsoluteFill>
  );
};

export const End: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = STRINGS[lang];
  const icon = spring({ frame, fps, config: { damping: 11, stiffness: 110 } });
  const pill = useSpring(26, 13, 130);
  const lines = interpolate(frame, [16, 34], [0, 1], { ...clamp, easing: easeOut });
  return (
    <AbsoluteFill style={{ alignItems: "center", paddingTop: 130, fontFamily: FONT }}>
      {[0, 1, 2].map((i) => {
        const p = ((frame + i * 22) % 66) / 66;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: 960 - 160,
              top: 290 - 160,
              width: 320,
              height: 320,
              borderRadius: 84,
              border: "3px solid #fff",
              scale: String(1 + p * 1.5),
              opacity: (1 - p) * 0.35 * Math.min(1, icon),
            }}
          />
        );
      })}
      <div
        style={{
          scale: String(icon),
          rotate: `${(1 - icon) * -40}deg`,
          borderRadius: 75,
          boxShadow: "0 40px 90px rgba(3,20,45,.45)",
          height: 320,
        }}
      >
        <Icon size={320} lines={lines} />
      </div>
      <div style={{ marginTop: 56 }}>
        <Words text="ShareKodi" size={170} delay={12} weight={800} />
      </div>
      <div
        style={{
          marginTop: 26,
          background: INK,
          color: "#fff",
          borderRadius: 60,
          padding: "22px 56px",
          fontSize: 78,
          fontWeight: 700,
          display: "flex",
          alignItems: "center",
          gap: 24,
          scale: String(0.6 + 0.4 * pill),
          opacity: Math.min(1, pill * 1.5),
          boxShadow: "0 24px 60px rgba(3,20,45,.4)",
        }}
      >
        <span style={{ width: 22, height: 22, borderRadius: 11, background: AMBER }} />
        {s.free}
      </div>
    </AbsoluteFill>
  );
};
