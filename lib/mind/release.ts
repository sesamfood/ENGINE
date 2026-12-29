import { isPreview } from "../page-title";

/** Production only has recipes and media until the rest of SESAM MIND is released. */
export const mindLimited = !isPreview;
