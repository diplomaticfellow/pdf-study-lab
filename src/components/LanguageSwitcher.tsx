import React from "react";
import { getTextDirection, translate, type AppLanguage } from "../utils/preferences";

interface LanguageSwitcherProps {
  language: AppLanguage;
  onChange: (language: AppLanguage) => void;
}

export function LanguageSwitcher({ language, onChange }: LanguageSwitcherProps) {
  return (
    <div className="language-switcher" role="group" aria-label={translate(language, "languageLabel")}>
      <button type="button" className={language === "en" ? "active" : ""} aria-pressed={language === "en"} aria-label={translate(language, "english")} onClick={() => onChange("en")}>EN</button>
      <button type="button" className={language === "ar" ? "active" : ""} aria-pressed={language === "ar"} aria-label={translate(language, "arabic")} dir={getTextDirection("ar")} onClick={() => onChange("ar")}>العربية</button>
    </div>
  );
}
