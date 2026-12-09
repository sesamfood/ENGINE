import type { ProductType } from "./unit-system";

export function normalizeProductSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function subsequenceScore(value: string, search: string) {
  if (!search) return 0;
  if (value === search) return 0;
  if (value.startsWith(search)) return 1;
  if (value.includes(search)) return 2;
  if (
    search
      .split(" ")
      .every((term) => value.split(" ").some((word) => word.startsWith(term)))
  )
    return 3;
  let cursor = 0;
  for (const character of value) {
    if (character === search[cursor]) cursor += 1;
  }
  return cursor === search.length ? 5 : null;
}

const synonymGroups = [
  ["kikært", "kikærter", "chickpea", "chickpeas", "garbanzo"],
  ["aubergine", "eggplant"],
  ["squash", "courgette", "zucchini"],
  ["koriander", "cilantro", "coriander"],
  ["kylling", "chicken"],
  ["oksekød", "beef"],
  ["svinekød", "pork"],
  ["kartoffel", "kartofler", "potato", "potatoes"],
  ["tomat", "tomater", "tomato", "tomatoes"],
  ["løg", "onion", "onions"],
  ["hvidløg", "garlic"],
  ["mælk", "milk"],
  ["smør", "butter"],
  ["ost", "cheese"],
  ["æg", "egg", "eggs"],
  ["mel", "flour"],
  ["sukker", "sugar"],
  ["olie", "oil"],
  ["rapsolie", "canola", "canola oil", "rapeseed oil"],
  ["ris", "rice"],
] as const;
const synonyms = new Map(
  synonymGroups.flatMap((group) =>
    group.map(
      (term) =>
        [
          normalizeProductSearch(term),
          normalizeProductSearch(group[0]),
        ] as const,
    ),
  ),
);
const phraseSynonyms = [...synonyms]
  .filter(([term]) => term.includes(" "))
  .sort(([left], [right]) => right.length - left.length)
  .map(
    ([phrase, replacement]) =>
      [phrase, new RegExp(`\\b${phrase}\\b`, "g"), replacement] as const,
  );

function synonymText(value: string) {
  for (const [phrase, pattern, replacement] of phraseSynonyms) {
    if (value.includes(phrase)) value = value.replace(pattern, replacement);
  }
  return value
    .split(" ")
    .map((term) => synonyms.get(term) ?? term)
    .join(" ");
}

// Entry j is the edit distance between `left` and the first j characters of `right`.
function prefixEditDistances(left: string, right: string) {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] +
          (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
    }
    previous = current;
  }

  return previous;
}

type PreparedSearch = { normalized: string; synonym: string };

// Normalize the query once per search instead of once per scored product.
function prepareSearch(search: string): PreparedSearch {
  const normalized = normalizeProductSearch(search.slice(0, 200));
  return { normalized, synonym: synonymText(normalized) };
}

export function productNameSearchScore(name: string, search: string) {
  return preparedNameScore(name, prepareSearch(search));
}

function preparedNameScore(name: string, search: PreparedSearch) {
  const normalizedName = normalizeProductSearch(name);
  const normalizedSearch = search.normalized;
  const direct = subsequenceScore(normalizedName, normalizedSearch);
  if (direct !== null) return direct;
  const synonymMatch = subsequenceScore(
    synonymText(normalizedName),
    search.synonym,
  );
  if (synonymMatch !== null) return 4 + synonymMatch / 10;
  const words = normalizedName.split(" ");
  let score = 6;
  for (const term of normalizedSearch.split(" ")) {
    if (term.length < 3) return null;
    const tolerance = Math.max(1, Math.floor(term.length / 3));
    let best = Number.POSITIVE_INFINITY;
    for (const word of words) {
      const maxLength = Math.min(word.length, term.length + tolerance);
      const minLength = Math.max(1, term.length - tolerance);
      if (maxLength < minLength) continue;
      const distances = prefixEditDistances(term, word.slice(0, maxLength));
      for (let length = minLength; length <= maxLength; length += 1) {
        best = Math.min(best, distances[length]);
      }
    }
    if (best > tolerance) return null;
    score += best;
  }
  return Math.min(score, 19);
}

// Searchable like a category, so "væske" lists all wet products.
const productTypeTerms: Record<ProductType, string> = {
  dry: "standard tørvare tørvarer dry",
  wet: "væske væsker wet",
  piece: "styk stk piece",
};

export function productSearchScore(
  name: string,
  categoryPath: string,
  search: string,
  productType?: ProductType | null,
) {
  return preparedProductScore(
    name,
    categoryPath,
    prepareSearch(search),
    productType,
  );
}

function preparedProductScore(
  name: string,
  categoryPath: string,
  search: PreparedSearch,
  productType?: ProductType | null,
) {
  if (productType) {
    categoryPath = [categoryPath, productTypeTerms[productType]]
      .filter(Boolean)
      .join(" · ");
  }
  const nameScore = preparedNameScore(name, search);
  // Name scores are at most 19 and category scores at least 20.
  if (nameScore !== null) return nameScore;
  const categoryMatch = preparedNameScore(categoryPath, search);
  const categoryScore = categoryMatch === null ? null : 20 + categoryMatch;
  if (categoryScore === null && categoryPath) {
    const combinedScore = preparedNameScore(`${name} ${categoryPath}`, search);
    return combinedScore === null ? null : 40 + combinedScore;
  }
  return categoryScore;
}

export function searchProducts<T>(
  products: readonly T[],
  search: string,
  fields: (product: T) => {
    name: string;
    categoryPath?: string;
    productType?: ProductType | null;
  },
) {
  if (!normalizeProductSearch(search)) return [...products];
  const prepared = prepareSearch(search);
  return products
    .flatMap((product) => {
      const { name, categoryPath = "", productType } = fields(product);
      const score = preparedProductScore(
        name,
        categoryPath,
        prepared,
        productType,
      );
      return score === null ? [] : [{ product, name, score }];
    })
    .sort(
      (left, right) =>
        left.score - right.score || left.name.localeCompare(right.name, "da"),
    )
    .map(({ product }) => product);
}
