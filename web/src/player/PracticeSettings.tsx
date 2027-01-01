import { useState } from "react";
import type { FormatDescriptor, JsonObject } from "../api/types";
import { PrimaryButton } from "../design/Buttons";
import { ShapeSettings } from "../make/ShapeSettings";
import { fieldValue, visibleFields } from "../plan/planModel";
import { t } from "../strings";

/**
 * How this practice works, in the same form as before it was made, so a
 * number the engine adds shows here by itself, under its own heading.
 */
export function PracticeSettings({ format, settings, saving, problem, onSave }: { format: FormatDescriptor; settings: JsonObject; saving: boolean; problem: string | undefined; onSave: (settings: JsonObject) => Promise<boolean> }) {
  const [draft, setDraft] = useState<JsonObject>();
  const [saved, setSaved] = useState(false);
  const shown = draft ?? settings;
  const valuesOf = (from: JsonObject) => Object.fromEntries(visibleFields(format, from).flatMap(({ key }) => (fieldValue(format, from, key) === undefined ? [] : [[key, fieldValue(format, from, key)!]]))) as JsonObject;
  const differs = JSON.stringify(valuesOf(shown)) !== JSON.stringify(valuesOf(settings));
  const save = async () => {
    if (!(await onSave(valuesOf(shown)))) return;
    setDraft(undefined);
    setSaved(true);
  };
  return (
    <form
      className="prc-settings"
      aria-label={t("practicePlayer.settings")}
      onSubmit={(e) => {
        e.preventDefault();
        if (differs && !saving) void save();
      }}
    >
      <p className="prc-quiet">{t("practicePlayer.settingsAbout")}</p>
      <ShapeSettings
        format={format}
        settings={shown}
        onChange={(next) => {
          setDraft(next);
          setSaved(false);
        }}
      />
      {problem && (
        <p className="prc-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="prc-formend">
        <PrimaryButton type="submit" disabled={saving || !differs}>
          {t("practicePlayer.save")}
        </PrimaryButton>
        <span className="prc-quiet" role="status">
          {saved && !differs ? t("practicePlayer.settingsSaved") : ""}
        </span>
      </div>
    </form>
  );
}
