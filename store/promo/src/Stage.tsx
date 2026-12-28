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
  Icon,
  clamp,
  easeOut,
  kf,
} from "./parts";
import rects from "./rects.json";
import { Lang, STRINGS } from "./strings";

// One continuous shot: browser -> the film flies to the TV -> the popup drives the TV.
// World coordinates for browser and TV; a single camera moves over them.

const CLICK_RIGHT = 36;
const CLICK_SEND = 70;
const FLY = 108;
const LAND = 156;
const POPUP = 228;
const CLICK_POPUP_SEND = 272;
const CLICK_TAB = 306;
const CLICK_PAUSE = 348;
const CLICK_PLAY = 386;
const CLICK_SUB = 412;
const CLICK_LANG = 458;
export const STAGE_FRAMES = 510;

const VIDEO = { x: 340, y: 292, w: 1240, h: 697 };
const TV = { x: 2360, y: 240, w: 1280, h: 720 };

const mix = (a: number, b: number, p: number) => a + (b - a) * p;

/** The film stops while Kodi is paused. */
const filmTime = (f: number) =>
  f < CLICK_PAUSE
    ? f
    : f < CLICK_PLAY
      ? CLICK_PAUSE
      : CLICK_PAUSE + (f - CLICK_PLAY);

const Browser: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const s = STRINGS[lang];
  return (
    <div
      style={{
        position: "absolute",
        left: VIDEO.x,
        top: VIDEO.y - 86,
        width: VIDEO.w,
        height: VIDEO.h + 86,
        borderRadius: 22,
        overflow: "hidden",
        background: "#26272c",
        boxShadow: "0 50px 120px rgba(5,28,60,.5)",
      }}
    >
      <div
        style={{
          height: 86,
          display: "flex",
          alignItems: "center",
          gap: 14,
          padding: "0 26px",
        }}
      >
        {["#ff6b5e", "#ffbf3b", "#3fc86a"].map((c) => (
          <span key={c} style={{ width: 18, height: 18, borderRadius: 9, background: c }} />
        ))}
        <div
          style={{
            flex: 1,
            margin: "0 20px",
            background: "#17181b",
            borderRadius: 26,
            color: "#c9ccd3",
            fontSize: 26,
            padding: "9px 26px",
          }}
        >
          {s.url}
        </div>
        <Icon size={46} />
      </div>
      <div
        style={{
          height: VIDEO.h,
          background: "#101114",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#8d9098",
          fontSize: 38,
          gap: 18,
        }}
      >
        {frame >= FLY ? <>{s.playingOnTv}</> : null}
      </div>
    </div>
  );
};

const Menu: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = STRINGS[lang];
  if (frame < CLICK_RIGHT || frame > CLICK_SEND + 8) return null;
  const p = spring({ frame: frame - CLICK_RIGHT, fps, config: { damping: 17, stiffness: 200 } });
  const hot = frame >= 56;
  const item = (label: React.ReactNode, active = false) => (
    <div
      style={{
        height: 62,
        display: "flex",
        alignItems: "center",
        gap: 16,
        padding: "0 26px",
        background: active ? "#3d5670" : "transparent",
      }}
    >
      {label}
    </div>
  );
  const rule = <div style={{ height: 1, background: "#47484f", margin: "8px 0" }} />;
  return (
    <div
      style={{
        position: "absolute",
        left: 846,
        top: 494,
        width: 440,
        padding: "10px 0",
        borderRadius: 16,
        background: "#2b2c31",
        color: "#eceef2",
        fontSize: 31,
        boxShadow: "0 30px 60px rgba(0,0,0,.55)",
        scale: String(0.6 + 0.4 * p),
        transformOrigin: "0 0",
        opacity: Math.min(1, p * 2) * interpolate(frame, [CLICK_SEND + 2, CLICK_SEND + 8], [1, 0], clamp),
      }}
    >
      {item(s.loop)}
      {item(s.saveAs)}
      {rule}
      {item(
        <>
          <Icon size={36} />
          <b>{s.send}</b>
        </>,
        hot,
      )}
      {rule}
      {item(s.inspect)}
    </div>
  );
};

const Toast: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = STRINGS[lang];
  if (frame < CLICK_SEND + 8 || frame > FLY + 30) return null;
  const p = spring({ frame: frame - CLICK_SEND - 8, fps, config: { damping: 15, stiffness: 130 } });
  return (
    <div
      style={{
        position: "absolute",
        left: 990,
        top: 690,
        width: 550,
        display: "flex",
        alignItems: "center",
        gap: 22,
        padding: "24px 28px",
        borderRadius: 20,
        background: "#2b2c31",
        border: "2px solid #44464d",
        color: "#fff",
        boxShadow: "0 30px 60px rgba(0,0,0,.55)",
        translate: `${(1 - p) * 620}px 0`,
        opacity: interpolate(frame, [FLY + 16, FLY + 30], [1, 0], clamp),
      }}
    >
      <Icon size={76} />
      <div>
        <div style={{ fontSize: 34, fontWeight: 700 }}>{s.toast}</div>
        <div style={{ fontSize: 26, color: "#b9bcc4" }}>{s.episode}</div>
      </div>
    </div>
  );
};

const Television: React.FC = () => (
  <>
    <div
      style={{
        position: "absolute",
        left: TV.x - 20,
        top: TV.y - 20,
        width: TV.w + 40,
        height: TV.h + 40,
        borderRadius: 26,
        background: "#121317",
        boxShadow: "0 60px 140px rgba(5,28,60,.55)",
      }}
    />
    <div
      style={{
        position: "absolute",
        left: TV.x + TV.w / 2 - 34,
        top: TV.y + TV.h + 20,
        width: 68,
        height: 46,
        background: "#121317",
      }}
    />
    <div
      style={{
        position: "absolute",
        left: TV.x + TV.w / 2 - 190,
        top: TV.y + TV.h + 64,
        width: 380,
        height: 18,
        borderRadius: 9,
        background: "#121317",
      }}
    />
  </>
);

/** The one film: it starts inside the browser and lands on the TV. */
const FlyingFilm: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const s = STRINGS[lang];
  const p = kf(frame, [[FLY, 0], [LAND, 1]]);
  const arc = Math.sin(p * Math.PI);
  const x = mix(VIDEO.x, TV.x, p);
  const y = mix(VIDEO.y, TV.y, p) - arc * 190;
  const w = mix(VIDEO.w, TV.w, p) * (1 - arc * 0.3);
  const h = mix(VIDEO.h, TV.h, p) * (1 - arc * 0.3);
  const paused = frame >= CLICK_PAUSE && frame < CLICK_PLAY;
  const switched = frame >= CLICK_LANG + 4;
  const subFlash = interpolate(frame, [CLICK_LANG + 4, CLICK_LANG + 30], [1, 0], clamp);
  return (
    <div
      style={{
        position: "absolute",
        left: x + (mix(VIDEO.w, TV.w, p) - w) / 2,
        top: y,
        width: w,
        height: h,
        overflow: "hidden",
        borderRadius: mix(0, 8, p) + arc * 24,
        rotate: `${-arc * 7}deg`,
        boxShadow: arc > 0.02 ? "0 50px 100px rgba(3,20,45,.6)" : "none",
      }}
    >
      <Film t={filmTime(frame)} id="stage" />
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: h * 0.06,
          display: "flex",
          justifyContent: "center",
        }}
      >
        <span
          style={{
            fontSize: w * 0.038,
            fontWeight: 600,
            color: switched && subFlash > 0 ? AMBER : "#fff",
            background: "rgba(5,8,18,.66)",
            borderRadius: 10,
            padding: `${w * 0.004}px ${w * 0.018}px`,
            opacity: interpolate(frame, [LAND - 4, LAND + 8], [0, 1], clamp),
            scale: String(1 + subFlash * (switched ? 0.08 : 0)),
          }}
        >
          {switched ? s.subtitle2 : s.subtitle}
        </span>
      </div>
      {paused ? (
        <AbsoluteFill
          style={{ background: "rgba(5,8,18,.5)", alignItems: "center", justifyContent: "center" }}
        >
          <div
            style={{
              display: "flex",
              gap: 46,
              scale: String(interpolate(frame, [CLICK_PAUSE, CLICK_PAUSE + 10], [1.6, 1], { ...clamp, easing: easeOut })),
            }}
          >
            <span style={{ width: 62, height: 210, borderRadius: 16, background: "#fff" }} />
            <span style={{ width: 62, height: 210, borderRadius: 16, background: "#fff" }} />
          </div>
        </AbsoluteFill>
      ) : null}
    </div>
  );
};

/** Camera: [frame, world x at screen centre, world y at screen centre, zoom] */
const CAM: [number, number, number, number][] = [
  [0, 960, 560, 0.86],
  [30, 960, 520, 0.95],
  [50, 1010, 465, 1.2],
  [78, 1020, 465, 1.24],
  [100, 1060, 470, 1.13],
  [FLY, 1060, 470, 1.11],
  [132, 2000, 520, 0.72],
  [LAND + 4, 3000, 442, 0.875],
  [POPUP - 6, 3000, 442, 0.885],
  [POPUP + 24, 3400, 500, 0.86],
  [CLICK_SUB, 3400, 500, 0.89],
  [CLICK_LANG - 8, 3330, 560, 0.9],
  [STAGE_FRAMES, 3330, 565, 0.94],
];

const PW = 640; // popup width on screen
const K = PW / 400; // css px -> screen px
const PX = 1200;
const PY = 120;

type R = { x: number; y: number; w: number; h: number };

const Popup: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (frame < POPUP) return null;
  const all = rects as unknown as Record<string, { w: number; h: number } & Record<string, unknown>>;
  const g = (name: string) => all[`${lang}-${name}`];

  const enter = spring({ frame: frame - POPUP, fps, config: { damping: 15, stiffness: 90 } });
  const state =
    frame < CLICK_POPUP_SEND + 3 ? "videos"
    : frame < CLICK_TAB + 2 ? "videos-sent"
    : frame < CLICK_PAUSE + 2 ? "remote"
    : frame < CLICK_PLAY + 2 ? "remote-paused"
    : frame < CLICK_SUB + 2 ? "remote"
    : frame < CLICK_LANG + 2 ? "sub-menu"
    : "sub-picked";
  const h = kf(frame, [[CLICK_TAB, g("videos").h], [CLICK_TAB + 12, g("remote").h]], easeOut) * K;

  // push in on the subtitle list, then pull back
  const zoom = kf(frame, [
    [POPUP + 18, 1], [POPUP + 38, 1.15], [CLICK_TAB - 18, 1.15], [CLICK_TAB, 1],
    [CLICK_SUB + 2, 1], [CLICK_SUB + 20, 1.04], [CLICK_LANG + 14, 1.04], [CLICK_LANG + 36, 1],
  ]);
  const originX = PW * 0.9;
  const originY = (frame < CLICK_PAUSE ? 56 : 250) * K;
  const toScreen = (cx: number, cy: number): [number, number] => [
    PX + originX + (cx * K - originX) * zoom,
    PY + originY + (cy * K - originY) * zoom,
  ];
  const centre = (r: R) => toScreen(r.x + r.w * 0.55, r.y + r.h * 0.6);

  const send = centre(g("videos").send as R);
  const tab = centre(g("videos").tabRemote as R);
  const play = centre(g("remote").play as R);
  const sub = centre(g("remote").sub as R);
  const opts = g("sub-menu").opts as R[];
  const optR = opts[lang === "tr" ? 1 : 2];
  const opt = toScreen(optR.x + 90, optR.y + optR.h * 0.6);

  const path: [number, [number, number]][] = [
    [POPUP + 14, [1150, 1000]],
    [CLICK_POPUP_SEND - 5, send],
    [CLICK_POPUP_SEND + 10, send],
    [CLICK_TAB - 5, tab],
    [CLICK_TAB + 10, tab],
    [CLICK_PAUSE - 5, play],
    [CLICK_PLAY + 6, play],
    [CLICK_SUB - 4, sub],
    [CLICK_SUB + 16, sub],
    [CLICK_LANG - 6, opt],
    [CLICK_LANG + 12, opt],
    [CLICK_LANG + 44, [1130, 940]],
  ];
  const cx = kf(frame, path.map(([f, p]) => [f, p[0]]));
  const cy = kf(frame, path.map(([f, p]) => [f, p[1]]));

  return (
    <>
      <div
        style={{
          position: "absolute",
          left: PX,
          top: PY,
          width: PW,
          height: h,
          borderRadius: 24,
          overflow: "hidden",
          background: "#131416",
          border: "2px solid #3a3c42",
          boxShadow: "0 60px 130px rgba(3,20,45,.65)",
          translate: `${(1 - enter) * 760}px 0`,
          rotate: `${(1 - enter) * 9}deg`,
          scale: String(zoom),
          transformOrigin: `${originX}px ${originY}px`,
        }}
      >
        <Img
          src={staticFile(`ui/${lang}-${state}.png`)}
          style={{ display: "block", width: PW }}
        />
      </div>
      {frame > POPUP + 14 ? (
        <Cursor
          x={cx}
          y={cy}
          clicks={[CLICK_POPUP_SEND, CLICK_TAB, CLICK_PAUSE, CLICK_PLAY, CLICK_SUB, CLICK_LANG]}
        />
      ) : null}
    </>
  );
};

export const Stage: React.FC<{ lang: Lang }> = ({ lang }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = STRINGS[lang];
  const at = (i: 1 | 2 | 3) => kf(frame, CAM.map((k) => [k[0], k[i]]));
  const cx = at(1);
  const cy = at(2);
  const z = at(3);

  // browser settles in with a slight turn
  const intro = spring({ frame, fps, config: { damping: 16, stiffness: 80 } });

  const curX = kf(frame, [[8, 1560], [CLICK_RIGHT - 3, 830], [CLICK_RIGHT + 8, 830], [58, 990], [CLICK_SEND + 6, 990], [100, 1360]]);
  const curY = kf(frame, [[8, 1000], [CLICK_RIGHT - 3, 480], [CLICK_RIGHT + 8, 480], [58, 680], [CLICK_SEND + 6, 680], [100, 960]]);

  return (
    <AbsoluteFill style={{ fontFamily: FONT }}>
      <AbsoluteFill style={{ perspective: 2200 }}>
        <AbsoluteFill
          style={{
            transform: `rotateY(${(1 - intro) * -18}deg) translateY(${(1 - intro) * 160}px)`,
          }}
        >
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              transformOrigin: "0 0",
              transform: `translate(${960 - cx * z}px, ${540 - cy * z}px) scale(${z})`,
            }}
          >
            <Browser lang={lang} />
            <Television />
            <FlyingFilm lang={lang} />
            <Menu lang={lang} />
            <Toast lang={lang} />
            {frame < FLY ? (
              <Cursor x={curX} y={curY} clicks={[CLICK_RIGHT, CLICK_SEND]} />
            ) : null}
          </div>
        </AbsoluteFill>
      </AbsoluteFill>

      <Popup lang={lang} />

      <Caption text={s.rightClick} from={8} to={52} />
      <Caption text={s.sendIt} from={53} to={FLY} />
      <Caption text={s.onTv} note={s.onTvNote} from={LAND - 6} to={POPUP + 4} />
      <Caption text={s.finds} from={POPUP + 14} to={CLICK_TAB + 4} left={120} size={60} />
      <Caption text={s.remote} from={CLICK_TAB + 6} to={CLICK_SUB - 4} left={120} size={60} />
      <Caption text={s.subs} from={CLICK_SUB - 2} to={STAGE_FRAMES + 30} left={120} size={60} />
    </AbsoluteFill>
  );
};
