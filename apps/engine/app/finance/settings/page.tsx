import { CashForecastSettingsPage } from "@/components/finance/cash-forecast-settings";
import { BankBalanceSetting } from "@/integrations/economic/client";

export default function CashForecastSettingsRoute() {
  return <CashForecastSettingsPage bankBalance={<BankBalanceSetting />} />;
}
