// The finds of the language stream for others: by type, habit, situation, project and days, with the number of the user's own words that were
// read there, so that a rate can be made. Of a source that was read more than once, one reading counts, the last one unless another is named, or its
// finds and words would be there twice. What a session's project or a document's situation is, is what it is now.

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { SourceRef } from "../../../shared/analysis-runs.ts";
import { LANGUAGE_TYPES, type LanguageCount, type LanguageFinds, type LanguageFindsParams, type LanguageFindTold, type LanguageReading, type LanguageType } from "../../../shared/language.ts";
import type { AnalysisDatabase } from "../database.ts";
import { IN_LAST_READING, READING, readingsOf } from "./again.ts";
import { languageFindOf, rows, sourceKey } from "./rows.ts";

const FINDS_LIMIT = 200;

export interface LanguageFindsOptions {
  database: AnalysisDatabase;
  about: (source: SourceRef) => { title: string | null; project: string | null };
  /** What stands beside each document, by its name. */
  documents: () => Promise<ReadonlyMap<string, { for: string | null; situation: string | null }>>;
}

const plus = (count: LanguageCount, times: number): void => {
  count.finds += 1;
  count.times += times;
};

export function languageFinds({ database, about, documents }: LanguageFindsOptions): (params: LanguageFindsParams) => Promise<LanguageFinds> {
  return async ({ types, language, habit, situation, kind, source, reading, project, from, to, wrong = false, limit = FINDS_LIMIT }) => {
    const beside = await documents();
    const known = new Map<string, ReturnType<typeof about>>();
    const its = (ref: SourceRef): ReturnType<typeof about> => {
      const key = sourceKey(ref);
      const held = known.get(key) ?? about(ref);
      known.set(key, held);
      return held;
    };
    const isIn = (ref: SourceRef): boolean =>
      (kind === undefined || ref.kind === kind) && (source === undefined || sourceKey(ref) === sourceKey(source)) && (project === undefined || (its(ref).project ?? WORKSPACE_PROJECT_ID) === project);
    const refOf = (r: Record<string, unknown>): SourceRef => ({ kind: r.source_kind as SourceRef["kind"], id: String(r.source_id) });
    const wanted = situation?.toLowerCase().split(/\s+/).filter((word) => word !== "") ?? [];

    return database.use((db) => {
      const inReading = reading === undefined ? `${IN_LAST_READING} AND ?3 IS NULL` : `${READING} = ?3`;
      const days = "(?1 IS NULL OR substr(day, 1, 10) >= ?1) AND (?2 IS NULL OR substr(day, 1, 10) <= ?2)";
      const found = rows(
        db,
        `SELECT * FROM (SELECT l.*, l.said_at AS day, ${READING} AS reading, m.note, m.marked_at FROM language_finds l JOIN pieces p ON p.id = l.piece AND ${inReading} LEFT JOIN marks m ON m.kind = 'language' AND m.id = CAST(l.id AS TEXT)) WHERE ${days} ORDER BY said_at DESC, id DESC`,
        from ?? null,
        to ?? null,
        reading ?? null,
      ).flatMap((r): LanguageFindTold[] => {
        const ref = refOf(r);
        const find = languageFindOf(r);
        if ((find.mark !== null && !wrong) || !isIn(ref)) return [];
        if ((types !== undefined && !types.includes(find.type)) || (language !== undefined && find.language !== language) || (habit !== undefined && find.habit?.toLowerCase() !== habit.toLowerCase())) return [];
        const about = ref.kind === "document" ? beside.get(ref.id) : undefined;
        const said = [find.situation, about?.for, about?.situation].join("\n").toLowerCase();
        return wanted.every((word) => said.includes(word)) ? [{ ...find, source: ref, ...its(ref) }] : [];
      });

      const total: LanguageCount = { finds: 0, times: 0 };
      const byType = Object.fromEntries(LANGUAGE_TYPES.map((type): [LanguageType, LanguageCount] => [type, { finds: 0, times: 0 }])) as Record<LanguageType, LanguageCount>;
      const habits = new Map<string, LanguageFinds["habits"][number]>();
      for (const { type, times, habit: name, saidAt } of found) {
        plus(total, times);
        plus(byType[type], times);
        if (name === null) continue;
        const key = `${type} ${name.toLowerCase()}`;
        // The newest comes first.
        const held = habits.get(key) ?? { habit: name, type, lastAt: saidAt, finds: 0, times: 0 };
        plus(held, times);
        habits.set(key, held);
      }

      const words = { all: 0, latin: 0, cyrillic: 0, other: 0 };
      for (const r of rows(db, `SELECT p.source_kind, p.source_id, w.script, sum(w.words) AS n FROM language_words w JOIN pieces p ON p.id = w.piece AND ${inReading} WHERE ${days} GROUP BY 1, 2, 3`, from ?? null, to ?? null, reading ?? null)) {
        if (!isIn(refOf(r))) continue;
        words[r.script as "latin" | "cyrillic" | "other"] += Number(r.n);
        words.all += Number(r.n);
      }
      const readings = (): LanguageReading[] => {
        const counts = new Map(
          rows(db, `SELECT p.source_kind, p.source_id, ${READING} AS reading, count(*) AS n FROM language_finds l JOIN pieces p ON p.id = l.piece GROUP BY 1, 2, 3`).map((r) => [`${sourceKey(refOf(r))} ${Number(r.reading)}`, Number(r.n)]),
        );
        return rows(db, "SELECT DISTINCT source_kind, source_id FROM pieces WHERE stream = 'language' ORDER BY 1, 2")
          .map(refOf)
          .filter(isIn)
          .flatMap((ref) =>
            readingsOf(db, ref)
              .filter(({ stream, pieces }) => stream === "language" && pieces !== null)
              .map(({ number, begunAt, endedAt, models, skills }) => ({ source: ref, title: its(ref).title, reading: number, begunAt, endedAt, models: models.language ?? [], skills: skills.language ?? [], finds: counts.get(`${sourceKey(ref)} ${number}`) ?? 0 })),
          );
      };
      return { ...(source === undefined && reading === undefined ? {} : { readings: readings() }), finds: found.slice(0, limit), total, byType, habits: [...habits.values()].sort((a, b) => b.times - a.times || (a.habit < b.habit ? -1 : 1)), words };
    });
  };
}
