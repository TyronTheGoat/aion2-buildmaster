/**
 * CP (combat power) sanity rule (Tyron 2026-12-07): from this value on, kisk shows a temporary buff value from certain
 * dungeons and Abyss content, not the character's real CP. Such a value is ignored everywhere: the last valid CP stays,
 * and it never goes into or shows up in the CP history.
 */
export const CP_BUFF_LIMIT = 380_000;

/** The CP when it is a real value (a positive number below the buff limit), else undefined. */
export const validCp = (cp: unknown): number | undefined =>
  typeof cp === "number" && Number.isFinite(cp) && cp > 0 && cp < CP_BUFF_LIMIT ? cp : undefined;
