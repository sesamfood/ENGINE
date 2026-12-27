import { v } from "convex/values";

export const organizationSignatureValidator = v.object({
  company: v.string(),
  website: v.string(),
  slogan: v.string(),
});
