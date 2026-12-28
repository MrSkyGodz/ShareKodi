import React from "react";
import { AbsoluteFill } from "remotion";
import { TransitionSeries, springTiming } from "@remotion/transitions";
import type {
  TransitionPresentation,
  TransitionPresentationComponentProps,
} from "@remotion/transitions";
import { Claims, End, Hook, Setup } from "./Scenes";
import { STAGE_FRAMES, Stage } from "./Stage";
import { Background } from "./parts";
import type { Lang } from "./strings";

// The camera flies "through": the old scene grows past the lens, the new one comes up
// from depth. The background stays put, so cuts never flash.
const Through: React.FC<
  TransitionPresentationComponentProps<Record<string, unknown>>
> = ({ children, presentationDirection, presentationProgress: p }) => {
  const entering = presentationDirection === "entering";
  return (
    <AbsoluteFill
      style={{
        scale: String(entering ? 0.72 + 0.28 * p : 1 + 0.5 * p),
        opacity: entering
          ? Math.min(1, Math.max(0, (p - 0.1) / 0.6))
          : Math.max(0, 1 - p * 1.4),
      }}
    >
      {children}
    </AbsoluteFill>
  );
};
const through = (): TransitionPresentation<Record<string, unknown>> => ({
  component: Through,
  props: {},
});

const T = 15;
const timing = springTiming({ config: { damping: 200 }, durationInFrames: T });

export const Promo: React.FC<{ lang: Lang }> = ({ lang }) => (
  <AbsoluteFill>
    <Background />
    <TransitionSeries>
      <TransitionSeries.Sequence name="Hook" durationInFrames={75}>
        <Hook lang={lang} />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={through()} timing={timing} />
      <TransitionSeries.Sequence name="Send, TV, remote" durationInFrames={STAGE_FRAMES}>
        <Stage lang={lang} />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={through()} timing={timing} />
      <TransitionSeries.Sequence name="Setup" durationInFrames={156}>
        <Setup lang={lang} />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={through()} timing={timing} />
      <TransitionSeries.Sequence name="No add-on and shortcuts" durationInFrames={105}>
        <Claims lang={lang} />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={through()} timing={timing} />
      <TransitionSeries.Sequence name="End card" durationInFrames={90}>
        <End lang={lang} />
      </TransitionSeries.Sequence>
    </TransitionSeries>
  </AbsoluteFill>
);
