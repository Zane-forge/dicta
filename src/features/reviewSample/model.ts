import lesson from "./lesson.json";

export { lesson };
export type Question = typeof lesson.questions[number];
export type Mark = Question["marks"][number];
export type Reference = { index: number; text?: string };
export type Passage = { begin: number; end: number };

export function segment(first: number, last = first): Passage {
  return { begin: lesson.sentences[first].start, end: lesson.sentences[last].end };
}

export function annotate(text: string, marks: Mark[]) {
  const pieces: { text: string; mark?: Mark }[] = [];
  let cursor = 0;
  const spans = marks.map(mark => ({ mark, at: text.indexOf(mark.quote) })).sort((a, b) => a.at - b.at);
  for (const { at, mark } of spans) {
    if (at < cursor || text.lastIndexOf(mark.quote) !== at) continue;
    if (at > cursor) pieces.push({ text: text.slice(cursor, at) });
    pieces.push({ text: mark.quote, mark });
    cursor = at + mark.quote.length;
  }
  if (cursor < text.length) pieces.push({ text: text.slice(cursor) });
  return pieces;
}

export function searchLesson(input: string) {
  const term = input.trim().toLowerCase();
  const match = (fields: string[]) => fields.some(s => s.toLowerCase().includes(term));
  return {
    sentences: lesson.sentences.filter(s => match([s.text, s.zh, s.phrase, s.meaning, s.grammar, s.listening])),
    questions: lesson.questions.flatMap(q => q.guidedQA.filter(qa =>
      match([qa.question, qa.answer])).map(qa => ({ ...qa, number: q.number }))),
  };
}
