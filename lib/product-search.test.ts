import { describe, expect, it } from "vitest";
import {
  normalizeProductSearch,
  productNameSearchScore,
  productSearchScore,
  searchProducts,
} from "./product-search";
import type { ProductType } from "./unit-system";

// Reference copy of the previous unoptimized implementation for exact equivalence verification.
function referenceNormalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("da-DK")
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const referenceSynonymGroups = [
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

const referenceSynonyms = new Map(
  referenceSynonymGroups.flatMap((group) =>
    group.map(
      (term) =>
        [referenceNormalize(term), referenceNormalize(group[0])] as const,
    ),
  ),
);

const referencePhraseSynonyms = [...referenceSynonyms]
  .filter(([term]) => term.includes(" "))
  .sort(([left], [right]) => right.length - left.length);

function referenceSynonymText(value: string) {
  for (const [phrase, replacement] of referencePhraseSynonyms) {
    value = value.replace(new RegExp(`\\b${phrase}\\b`, "g"), replacement);
  }
  return value
    .split(" ")
    .map((term) => referenceSynonyms.get(term) ?? term)
    .join(" ");
}

function referenceSubsequenceScore(value: string, search: string) {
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

function referenceEditDistance(left: string, right: string) {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1]! + 1,
        previous[rightIndex]! + 1,
        previous[rightIndex - 1]! +
          (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length]!;
}

function referenceNameScore(name: string, search: string) {
  const normalizedName = referenceNormalize(name);
  const normalizedSearch = referenceNormalize(search.slice(0, 200));
  const direct = referenceSubsequenceScore(normalizedName, normalizedSearch);
  if (direct !== null) return direct;
  const synonymMatch = referenceSubsequenceScore(
    referenceSynonymText(normalizedName),
    referenceSynonymText(normalizedSearch),
  );
  if (synonymMatch !== null) return 4 + synonymMatch / 10;
  const words = normalizedName.split(" ");
  let score = 6;
  for (const term of normalizedSearch.split(" ")) {
    if (term.length < 3) return null;
    const tolerance = Math.max(1, Math.floor(term.length / 3));
    let best = Number.POSITIVE_INFINITY;
    for (const word of words) {
      for (
        let length = Math.max(1, term.length - tolerance);
        length <= Math.min(word.length, term.length + tolerance);
        length += 1
      ) {
        best = Math.min(best, referenceEditDistance(term, word.slice(0, length)));
      }
    }
    if (best > tolerance) return null;
    score += best;
  }
  return Math.min(score, 19);
}

const referenceProductTypeTerms: Record<ProductType, string> = {
  dry: "standard tørvare tørvarer dry",
  wet: "væske væsker wet",
  piece: "styk stk piece",
};

function referenceProductSearchScore(
  name: string,
  categoryPath: string,
  search: string,
  productType?: ProductType | null,
) {
  if (productType) {
    categoryPath = [categoryPath, referenceProductTypeTerms[productType]]
      .filter(Boolean)
      .join(" · ");
  }
  const nameScore = referenceNameScore(name, search);
  const categoryMatch = referenceNameScore(categoryPath, search);
  const categoryScore = categoryMatch === null ? null : 20 + categoryMatch;
  if (nameScore === null && categoryScore === null && categoryPath) {
    const combinedScore = referenceNameScore(
      `${name} ${categoryPath}`,
      search,
    );
    return combinedScore === null ? null : 40 + combinedScore;
  }
  if (nameScore === null) return categoryScore;
  if (categoryScore === null) return nameScore;
  return Math.min(nameScore, categoryScore);
}

function referenceSearchProducts<T>(
  products: readonly T[],
  search: string,
  fields: (product: T) => {
    name: string;
    categoryPath?: string;
    productType?: ProductType | null;
  },
) {
  if (!referenceNormalize(search)) return [...products];
  return products
    .flatMap((product) => {
      const { name, categoryPath = "", productType } = fields(product);
      const score = referenceProductSearchScore(
        name,
        categoryPath,
        search,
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

type SampleProduct = {
  id: string;
  name: string;
  categoryPath: string;
  productType: ProductType | null;
};

const categories = [
  "Grøntsager · Frisk",
  "Kød · Fjerkræ",
  "Mejeri · Ost",
  "Tørvarer · Mel og gryn",
  "Drikkevarer · Væske",
  "Emballage · Takeaway",
  "Krydderier · Urter",
  "Kolonial · Olie",
  "",
];

const baseNames = [
  "Kikærter",
  "Aubergine",
  "Squash",
  "Koriander",
  "Kyllingebryst",
  "Oksekød hakket",
  "Svinekød mørbrad",
  "Kartofler nye",
  "Tomater cherry",
  "Rødløg",
  "Hvidløg",
  "Sødmælk",
  "Smør usaltet",
  "Mozzarella ost",
  "Frilandsæg",
  "Hvedemel",
  "Rørsukker",
  "Rapsolie",
  "Jasminris",
  "Avocado moden",
  "Crème fraîche 38%",
  "Canola oil 5L",
  "Æblemost økologisk",
  "Østerssauce",
  "",
];

const sampleCatalog: SampleProduct[] = Array.from({ length: 500 }, (_, i) => ({
  id: `prod-${i}`,
  name:
    i === 499
      ? ""
      : `${baseNames[i % baseNames.length]} ${Math.floor(i / baseNames.length) + 1} (${i % 2 === 0 ? "økologisk" : "standard"})`,
  categoryPath: categories[i % categories.length]!,
  productType: ([null, "dry", "wet", "piece"] as const)[i % 4]!,
}));

const testQueries = [
  "",
  "   ",
  "a",
  "ø",
  "kylling",
  "chicken",
  "chickpea",
  "garbanzo",
  "canola oil",
  "rapeseed oil",
  "rapsolie",
  "grøntsager væske",
  "avokado",
  "kartofl",
  "tomat frisk",
  "crème",
  "creme fraiche",
  "moden grøntsag",
  "xyznotfound",
  "ab cd",
  "kylling økologisk kød",
  "styk",
  "tørvarer",
  "æblemost",
  "kkrtr",
];

describe("product-search", () => {
  it("normalizes Danish and diacritic characters identically", () => {
    const inputs = [
      "Kikærter",
      "Rødløg & Hvidløg",
      "Crème fraîche 38%",
      "ÆØÅ æøå",
      "  Canola-Oil (5L) ",
      "",
      "---",
      "Plain ASCII 123",
    ];
    for (const input of inputs) {
      expect(normalizeProductSearch(input)).toBe(referenceNormalize(input));
    }
  });

  it("produces 100% identical scores and rankings to the reference implementation", () => {
    const subset = sampleCatalog.slice(0, 120);
    for (const query of testQueries) {
      for (const product of subset) {
        expect(productNameSearchScore(product.name, query)).toBe(
          referenceNameScore(product.name, query),
        );
        expect(
          productSearchScore(
            product.name,
            product.categoryPath,
            query,
            product.productType,
          ),
        ).toBe(
          referenceProductSearchScore(
            product.name,
            product.categoryPath,
            query,
            product.productType,
          ),
        );
      }

      const actual = searchProducts(sampleCatalog, query, (p) => p);
      const expected = referenceSearchProducts(sampleCatalog, query, (p) => p);
      expect(actual.map((p) => p.id)).toEqual(expected.map((p) => p.id));
    }
  });

  it("benchmarks faster than the unoptimized reference on 500 products", () => {
    const benchQueries = [
      "kylling",
      "chickpea",
      "canola oil",
      "grøntsager væske",
      "avokado",
      "kartofl",
      "tomat frisk",
      "xyznotfound",
    ];

    // Warmup
    for (const q of benchQueries) {
      referenceSearchProducts(sampleCatalog, q, (p) => p);
      searchProducts(sampleCatalog, q, (p) => p);
    }

    const iterations = 10;
    const refStart = performance.now();
    for (let iter = 0; iter < iterations; iter += 1) {
      for (const q of benchQueries) {
        referenceSearchProducts(sampleCatalog, q, (p) => p);
      }
    }
    const refMs =
      (performance.now() - refStart) / (iterations * benchQueries.length);

    const optStart = performance.now();
    for (let iter = 0; iter < iterations; iter += 1) {
      for (const q of benchQueries) {
        searchProducts(sampleCatalog, q, (p) => p);
      }
    }
    const optMs =
      (performance.now() - optStart) / (iterations * benchQueries.length);

    console.info(
      `[product-search bench 500 products] reference=${refMs.toFixed(3)}ms/search optimized=${optMs.toFixed(3)}ms/search speedup=${(refMs / optMs).toFixed(1)}x`,
    );
    expect(optMs).toBeLessThan(refMs);
  });
});
