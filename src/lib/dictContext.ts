import type { WordEntry } from "@/core/types";

/** The dictionary's facts about a word, as the AI prompt gets them (built by the AI route, and here for "Copy prompt"). */
export function buildDictContext(entry: WordEntry): string {
  const lines: string[] = [];
  lines.push(`Chữ/từ: ${entry.simp}${entry.trad !== entry.simp ? ` / ${entry.trad}` : ""}`);
  lines.push(`Bính âm: ${entry.pinyin}`);
  if (entry.sinoVietnamese) lines.push(`Hán Việt: ${entry.sinoVietnamese}`);
  if (entry.statistics.hskLevel) lines.push(`HSK: ${entry.statistics.hskLevel}`);
  if (entry.definitionVi) lines.push(`Nghĩa tiếng Việt: ${entry.definitionVi}`);
  if (entry.definitionsEn.length > 0) lines.push(`Nghĩa tiếng Anh: ${entry.definitionsEn.join("; ")}`);
  if (entry.etymology) {
    const typeLabel = (t: string) => t === "meaning" ? "nghĩa" : t === "sound" ? "gợi âm" : "không rõ";
    if (entry.etymology.notes) lines.push(`Ghi chú nguồn gốc: ${entry.etymology.notes}`);
    if (entry.etymology.components.length > 0) {
      lines.push("Thành phần:");
      for (const c of entry.etymology.components) {
        const sv = c.sinoVietnamese ? ` / Hán Việt: ${c.sinoVietnamese}` : "";
        lines.push(`  - ${c.char} (${typeLabel(c.type)}): ${c.definition} [${c.pinyin}]${sv}`);
      }
    }
  }
  return lines.join("\n");
}
