import { FeatureToggle } from "@/components/organization/feature-toggle";
import { ScreenSettings } from "@/components/organization/screen-settings";

export default function AdministrationScreensPage() {
  return (
    <div className="flex flex-col gap-6 pb-10">
      <FeatureToggle feature="screens" />
      <ScreenSettings />
    </div>
  );
}
