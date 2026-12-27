import { v, type Infer } from "convex/values";

export const organizationSignatureValidator = v.object({
  company: v.string(),
  website: v.string(),
  slogan: v.string(),
});

export type OrganizationSignature = Infer<typeof organizationSignatureValidator>;

export function normalizeOrganizationSignature({
  company,
  website,
  slogan,
}: OrganizationSignature): OrganizationSignature {
  return {
    company: company.trim(),
    website: website
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/+$/, ""),
    slogan: slogan.trim(),
  };
}

/** Expects a normalized signature. */
export function getOrganizationSignatureError(signature: OrganizationSignature) {
  if (Object.values(signature).some((value) => value.length > 80)) {
    return "Hvert felt må højst være 80 tegn";
  }
  if (signature.website && !/^[^\s/@:]+\.[^\s/@:]{2,}(\/\S*)?$/.test(signature.website)) {
    return "Angiv en gyldig hjemmeside, for eksempel eksempel.dk";
  }
  return null;
}
