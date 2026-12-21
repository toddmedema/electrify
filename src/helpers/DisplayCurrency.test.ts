import { systemCurrency } from "./DisplayCurrency";
import { formatMoneyFull } from "./Format";

it.each([
  ["fr-FR", "EUR"],
  ["en-GB", "GBP"],
  ["fr-CA", "CAD"],
  ["ru-RU", "RUB"],
  ["ru", "RUB"],
  ["sr-Latn-RS", "RSD"],
  ["fr-BF", "XOF"],
  ["en-GI", "GBP"],
  ["es-PR", "USD"],
  ["ja", "JPY"],
  ["zh-Hant-TW", "TWD"],
  ["en-US", "USD"],
  ["en-ZZ", "USD"],
  ["not_a_locale", "USD"],
])("resolves %s to %s", (language, code) => {
  expect(systemCurrency(language).code).toBe(code);
});

it("converts the original dollars once, including fractional losses", () => {
  expect(formatMoneyFull(-12.5, systemCurrency("fr-FR"), 4)).toBe("-€10.6375");
});
