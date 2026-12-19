import { describe, expect, it } from "vitest";
import catalogJson from "../../public/content/catalog.json";
import indexJson from "../../public/content/cam20/index.json";
import sectionJson from "../../public/content/cam20/t1s1.json";
import { loadSection, parseBooksCatalog, parseContentIndex, parseSection, sentenceAudioUrl } from "./loader";

describe("parseBooksCatalog", () => {
  it("读得进已接入题库清单，且不含未接入册号", () => {
    const catalog = parseBooksCatalog(catalogJson);
    expect(catalog?.books).toEqual([
      { id: "cam20", title: "剑桥雅思 20", path: "cam20" },
      { id: "cam19", title: "剑桥雅思 19", path: "cam19" },
      { id: "cam18", title: "剑桥雅思 18", path: "cam18" },
      { id: "cam17", title: "剑桥雅思 17", path: "cam17" },
      { id: "cam16", title: "剑桥雅思 16", path: "cam16" },
      { id: "cet4y202606", title: "2026 年 6 月四级", path: "cet4y202606", exam: "cet4", year: 2026, month: 6 },
      { id: "cet4y202512", title: "2025 年 12 月四级", path: "cet4y202512", exam: "cet4", year: 2025, month: 12 },
      { id: "cet4y202506", title: "2025 年 6 月四级", path: "cet4y202506", exam: "cet4", year: 2025, month: 6 },
      { id: "cet4y202412", title: "2024 年 12 月四级", path: "cet4y202412", exam: "cet4", year: 2024, month: 12 },
      { id: "cet6y202606", title: "2026 年 6 月六级", path: "cet6y202606", exam: "cet6", year: 2026, month: 6 },
      { id: "cet6y202512", title: "2025 年 12 月六级", path: "cet6y202512", exam: "cet6", year: 2025, month: 12 },
      { id: "cet6y202506", title: "2025 年 6 月六级", path: "cet6y202506", exam: "cet6", year: 2025, month: 6 },
      { id: "cet6y202412", title: "2024 年 12 月六级", path: "cet6y202412", exam: "cet6", year: 2024, month: 12 },
    ]);
  });

  it("格式不对或重复 id 时返回 null", () => {
    expect(parseBooksCatalog({ books: [] })).toEqual({ books: [] });
    expect(parseBooksCatalog({ books: [{ id: "cam20", title: "剑桥雅思 20", path: "../x" }] })).toBeNull();
    expect(
      parseBooksCatalog({
        books: [
          { id: "cam20", title: "剑桥雅思 20", path: "cam20" },
          { id: "cam20", title: "重复", path: "cam20b" },
        ],
      }),
    ).toBeNull();
  });
});

describe("parseContentIndex", () => {
  it("读得进剑 20 的目录", () => {
    const index = parseContentIndex(indexJson);
    expect(index?.book).toBe("cam20");
    expect(index?.sections).toHaveLength(16);
    expect(index?.sections[0]).toMatchObject({ id: "t1s1", test: 1, section: 1 });
  });

  it("格式不对时返回 null", () => {
    expect(parseContentIndex({ book: "", sections: [] })).toBeNull();
    expect(parseContentIndex({ book: "cam20", sections: [{ id: "t9s9" }] })).toBeNull();
    expect(parseContentIndex({ book: "cam20", sections: [] }, "cam21")).toBeNull();
  });
});

describe("parseSection", () => {
  it("读得进 t1s1", () => {
    const section = parseSection(sectionJson);
    expect(section?.id).toBe("t1s1");
    expect(section?.sentences.length).toBeGreaterThan(0);
    expect(section?.sentences[0]?.blanks[0]?.answer).toBe("advice");
  });

  it("拒绝未知书号或 Section，且不发请求", async () => {
    await expect(loadSection("../x", "t1s1")).rejects.toThrow("unknown book");
    await expect(loadSection("cam20", "../index")).rejects.toThrow("unknown section");
  });
});

describe("sentenceAudioUrl", () => {
  it("音频地址带上书号，不再写死某一册", () => {
    expect(sentenceAudioUrl("cam19", "audio/t1s1/000.mp3")).toBe("/content/cam19/audio/t1s1/000.mp3");
    expect(sentenceAudioUrl("cam20", "audio/t1s1/000.mp3")).toBe("/content/cam20/audio/t1s1/000.mp3");
    expect(sentenceAudioUrl("cam16", "audio/t4s4/027.mp3")).toBe("/content/cam16/audio/t4s4/027.mp3");
  });
});
