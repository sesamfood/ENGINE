import { isPreview } from "../page-title";

/** Production only has the media page until the rest of SESAM MIND is released. */
export const mindMediaOnly = !isPreview;
