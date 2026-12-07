import { expect, test } from "vitest";
import { CP_BUFF_LIMIT, validCp } from "../cp";
import { FLORENTINA } from "../fixtures/florentina";
import { charFromApi, mergeKiskGear, type KiskGear } from "../kisk/api";

const later = Date.parse(FLORENTINA.source.fetchedAt) + 3_600_000;
const api = (combatPower: number): KiskGear => ({
  fetched: later, combatPower,
  items: FLORENTINA.gear.map((g) => ({ slot: "x", name: g.name, grade: g.rarity, icon: g.icon, level: g.level, enchantLevel: g.enhance, exceedLevel: g.exceed, subStats: [], subSkills: [] })),
});

test("CP from 380,000 on is a dungeon/Abyss buff value", () => {
  expect(CP_BUFF_LIMIT).toBe(380_000);
  expect(validCp(379_999)).toBe(379_999);
  expect(validCp(380_000)).toBeUndefined();
  expect(validCp(412_345)).toBeUndefined();
  expect(validCp(undefined)).toBeUndefined();
});

test("a buff CP from kisk keeps the last valid CP", () => {
  expect(mergeKiskGear(FLORENTINA, api(395_000))!.combatPower).toBe(FLORENTINA.combatPower);
  expect(mergeKiskGear(FLORENTINA, api(201_000))!.combatPower).toBe(201_000);
});

test("a new character with only a buff CP has no CP", () => {
  const c = charFromApi({ region: "eu", server: "odar", name: "X" }, { armory: { combatPower: 390_000 } }, api(390_000), []);
  expect(c.combatPower).toBeUndefined();
});
