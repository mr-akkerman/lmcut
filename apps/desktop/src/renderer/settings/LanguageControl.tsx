import { useTranslation } from "react-i18next";
import { AppSelect } from "../components/AppSelect";
import { CardGroupRow } from "../components/CardGroup";
import { LOCALE_LABELS, SUPPORTED_LOCALES, type Locale } from "../i18n";
import { setLocale, useLanguage } from "./appSettingsStore";

const isLocale = (value: string): value is Locale =>
  (SUPPORTED_LOCALES as readonly string[]).includes(value);

/** UI language selector. Options are autonyms, so each reads in its own
 * language whatever the UI currently speaks. */
export function LanguageControl() {
  const { t, i18n } = useTranslation();
  const persisted = useLanguage();
  const live = i18n.resolvedLanguage ?? "en-US";
  const value =
    persisted !== undefined && isLocale(persisted)
      ? persisted
      : (SUPPORTED_LOCALES.find((l) => l.split("-")[0] === live.split("-")[0]) ?? "en-US");
  return (
    <CardGroupRow label={t("language.switch_label")}>
      <AppSelect
        className="settings-select"
        ariaLabel={t("language.switch_label")}
        value={value}
        options={SUPPORTED_LOCALES.map((locale) => ({ value: locale, label: LOCALE_LABELS[locale] }))}
        onValueChange={(next) => {
          if (isLocale(next)) setLocale(next);
        }}
      />
    </CardGroupRow>
  );
}
