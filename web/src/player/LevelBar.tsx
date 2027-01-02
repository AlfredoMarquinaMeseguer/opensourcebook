import type { Practising } from "../api/types";
import { t } from "../strings";
import { levelName, levelTint, levelWords, shares } from "./levels";

/**
 * How far the concepts that are on have come: one bar with the share at
 * each level, and under it each level's number, name and percentage, so
 * nothing is said by colour alone.
 */
export function LevelBar({ now }: { now: Pick<Practising, "levels" | "standings"> }) {
  const counts = now.levels.map((level) => now.standings.filter((entry) => entry.level === level.id).length);
  const percent = shares(counts);
  const learned = now.standings.filter((entry) => entry.standing === "learned").length;
  const howMany = (n: number) => (n === 1 ? t("practise.conceptOne") : t("practise.conceptMany", { n }));
  return (
    <section className="lvb" aria-label={t("practise.levels")}>
      <div className="lvb-bar" aria-hidden="true">
        {now.levels.map((level, index) => counts[index]! > 0 && <i key={level.id} style={{ ...levelTint(now.levels, level.id), flexGrow: counts[index]! }} title={`${levelWords(now.levels, level.id)} · ${howMany(counts[index]!)}`} />)}
      </div>
      <ul>
        {now.levels.map((level, index) => (
          <li key={level.id} className={counts[index] ? undefined : "none"} title={howMany(counts[index]!)}>
            <span className="lv-n" style={levelTint(now.levels, level.id)}>
              {level.id}
            </span>
            {levelName(now.levels, level.id)} <b>{percent[index]}%</b>
          </li>
        ))}
      </ul>
      <p className="prc-quiet">{t("practise.learnedOf", { n: learned, of: now.standings.length })}</p>
    </section>
  );
}
