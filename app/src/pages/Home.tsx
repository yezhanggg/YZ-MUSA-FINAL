// Home: what the project is and two ways in, the slides and the tool, as a scroll story
// (components/ui/backyard-landing-scroll.tsx). Narrow screens get a stacked page.
import { useEffect } from 'react';
import { BackyardLandingScroll } from '../components/ui/backyard-landing-scroll';
import { FACTS, PLACE_BARS } from './slideFacts';
import { SLIDES_HREF, TOOL_HREF } from '../lib/router';
import lotImage from '../assets/home_lot.jpg';
import methodImage from '../../../musa6950/docs/figures/03_example_prediction.png';

/** The project's public repository. The card shows 305 Alice St, Pittsburgh (lot 42003-0033F00236000000, lot data 13). */
const REPO = 'https://github.com/yezhanggg/YZ-MUSA-FINAL';

export default function Home() {
  useEffect(() => {
    document.title = 'Room for a Backyard Home';
  }, []);
  return (
    <BackyardLandingScroll
      slidesHref={SLIDES_HREF}
      methodHref={`${REPO}/blob/main/musa6950/docs/methods.md`}
      githubHref={REPO}
      toolHref={TOOL_HREF}
      lotImage={lotImage}
      methodImage={methodImage}
      facts={FACTS}
      bars={PLACE_BARS}
    />
  );
}
