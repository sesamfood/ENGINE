import { isPreview } from "../page-title";

/** Production only has the onboarding plan, recipes and media until the pages with staff data are released. */
export const familyLimited = !isPreview;
