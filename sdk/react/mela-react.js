/*! Mela Scale for React (16.8+). Plain JavaScript, no JSX, no dependencies besides React.
 *
 *   import MelaScale from "./mela-sdk.mjs";
 *   import { MelaProvider, useMela, usePlacement } from "./mela-react.js";
 *
 *   const mela = MelaScale.init({ endpoint, apiKey });      // once, outside your components
 *
 *   <MelaProvider client={mela}><Game /></MelaProvider>
 *
 *   function Banner() {
 *     const { ref, interaction } = usePlacement("lobby-banner");  // impressions + viewability, automatically
 *     return <img ref={ref} onClick={() => interaction()} src="/brand/banner.png" alt="" />;
 *   }
 *
 *   const mela = useMela();  mela.levelComplete("world-1", { score });
 */
import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState } from "react";

const MelaContext = createContext(null);

/* Makes the client available to usePlacement/useMela. Starts a session when it mounts;
   the SDK itself ends it when the page is hidden or closed. */
export function MelaProvider({ client, children }) {
  useEffect(() => {
    if (client && !client.sessionId) client.sessionStart();
  }, [client]);
  return createElement(MelaContext.Provider, { value: client }, children);
}

export function useMela() {
  const client = useContext(MelaContext);
  if (!client) throw new Error("useMela/usePlacement need a <MelaProvider client={…}> above them");
  return client;
}

/* DOM placements (an <img>, <div>, <video>…): pass the returned ref to the element.
   Sends one impression when it first shows and one viewable impression once 50% of it has been
   on screen for 1 s, per session. Options: { threshold: 0.5, minMs: 1000 }. */
export function usePlacement(placementKey, options) {
  const client = useMela();
  const [el, setEl] = useState(null);
  const threshold = options && options.threshold;
  const minMs = options && options.minMs;
  useEffect(() => {
    if (!el || !placementKey) return undefined;
    return client.observeElement(el, placementKey, { threshold, minMs });
  }, [client, el, placementKey, threshold, minMs]);
  const interaction = useCallback((props) => client.interaction(placementKey, props), [client, placementKey]);
  const click = useCallback((props) => client.click(placementKey, props), [client, placementKey]);
  return { ref: setEl, interaction, click };
}

/* Canvas/WebGL placements inside React (react-three-fiber, Pixi…): a tracker you feed a 0..1
   visible fraction, e.g. from useFrame. Stable across renders. */
export function usePlacementTracker(placementKey, options) {
  const client = useMela();
  const ref = useRef(null);
  if (!ref.current || ref.current.key !== placementKey || ref.current.client !== client) {
    ref.current = { key: placementKey, client, tracker: client.placement(placementKey, options) };
  }
  return ref.current.tracker;
}
