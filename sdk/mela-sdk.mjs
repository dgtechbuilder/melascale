/*! Mela Scale JavaScript SDK v1.1.0, as an ES module. Keep it next to mela-sdk.js.
 *
 *   import MelaScale from "./mela-sdk.mjs";
 *   const mela = MelaScale.init({ endpoint, apiKey });
 */
import "./mela-sdk.js";

const MelaScale = globalThis.MelaScale;
export const init = MelaScale.init;
export const guessRegion = MelaScale.guessRegion;
export const version = MelaScale.version;
export default MelaScale;
