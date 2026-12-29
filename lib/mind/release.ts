import { isPreview } from "../page-title";

/** Production only has courses, recipes and media until the pages with staff data are released. */
export const mindLimited = !isPreview;
