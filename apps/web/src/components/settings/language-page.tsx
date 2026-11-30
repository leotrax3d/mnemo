import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  getLocalePreference,
  setLocalePreference,
  t,
  useLocale,
  type LocalePreference,
} from "@/i18n";
import { useState } from "react";

/** Language names are shown in their own language so they stay findable. */
const OPTIONS: { value: LocalePreference; label: () => string }[] = [
  { value: "system", label: () => t("language.system") },
  { value: "en", label: () => "English" },
  { value: "de", label: () => "Deutsch" },
];

/** Settings → General: interface language. Learning content is never translated. */
export function LanguagePage() {
  useLocale();
  const [pref, setPref] = useState<LocalePreference>(getLocalePreference);
  return (
    <section aria-labelledby="language-heading" className="space-y-3">
      <h2 id="language-heading" className="text-base">
        {t("language.title")}
      </h2>
      <p className="text-[13px] text-muted-foreground">{t("language.hint")}</p>
      <RadioGroup
        value={pref}
        aria-labelledby="language-heading"
        onValueChange={(v) => {
          const next = v as LocalePreference;
          setPref(next);
          setLocalePreference(next);
        }}
      >
        {OPTIONS.map((o) => (
          <div key={o.value} className="flex items-center gap-2 pointer-coarse:min-h-11">
            <RadioGroupItem value={o.value} id={`language-${o.value}`} />
            <Label htmlFor={`language-${o.value}`}>{o.label()}</Label>
          </div>
        ))}
      </RadioGroup>
    </section>
  );
}
