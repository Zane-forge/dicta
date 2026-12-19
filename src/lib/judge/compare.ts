import { matchesPhrase } from "./normalize";
import { samePureNumber } from "./numbers";

export function answersEquivalent(input: string, answer: string): boolean {
  if (matchesPhrase(input, answer)) return true;
  return samePureNumber(input, answer);
}
