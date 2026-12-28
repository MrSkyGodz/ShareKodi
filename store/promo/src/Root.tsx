import { Composition } from "remotion";
import { Promo } from "./Promo";

// 75 + 510 + 156 + 105 + 90 - 4 x 15 (transition overlaps) = 876 frames, 29.2 s
export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="PromoTR"
        component={Promo}
        width={1920}
        height={1080}
        fps={30}
        durationInFrames={876}
        defaultProps={{ lang: "tr" as const }}
      />
      <Composition
        id="PromoEN"
        component={Promo}
        width={1920}
        height={1080}
        fps={30}
        durationInFrames={876}
        defaultProps={{ lang: "en" as const }}
      />
    </>
  );
};
