// A Produkt's unit override wins over the supplier-wide disabled units.
export function orderUnitRule(supplier: {
  disabledUnitIds?: readonly string[];
  unitOverrides?: readonly {
    productId: string;
    unitId: string;
    enabled: boolean;
  }[];
}) {
  const disabled = new Set(supplier.disabledUnitIds);
  const overrides = new Map(
    supplier.unitOverrides?.map((item) => [
      `${item.productId}:${item.unitId}`,
      item.enabled,
    ]),
  );
  return (productId: string, unitId: string) =>
    overrides.get(`${productId}:${unitId}`) ?? !disabled.has(unitId);
}

// Only built-in weight and volume units (g, kg, ml, L, …) may be ordered in fractions.
export function allowsFractions(unit: { systemKey?: string }) {
  return /^(dry|wet):/.test(unit.systemKey ?? "");
}
