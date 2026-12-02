// OnlinePOS sends payment types in lowercase, such as "wolt".
export function paymentTypeLabel(paymentType: string) {
  return paymentType.charAt(0).toUpperCase() + paymentType.slice(1);
}
