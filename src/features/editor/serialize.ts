import type { Node } from "prosemirror-model";
import { sjSchema, N } from "./schema";

export interface EditorSnapshot {
  bodyJson: string;
  plainText: string;
  wordCount: number;
}

/** 空文档：单个空段落。 */
export function emptyDoc(): Node {
  return sjSchema.topNodeType.create(null, N("paragraph").create());
}

/** 从持久化的 bodyJson 字符串安全解析文档；损坏则回退空文档。 */
export function docFromJson(raw: string): Node {
  if (!raw || raw === "{}" || raw === "null") return emptyDoc();
  try {
    const json = JSON.parse(raw);
    const node = sjSchema.nodeFromJSON(json);
    // 空内容补一个段落，保证可编辑。
    if (node.childCount === 0) return emptyDoc();
    return node;
  } catch {
    return emptyDoc();
  }
}

/** 抽取纯文本（块间以换行分隔），用于字数统计与 FTS。 */
export function plainTextOf(node: Node): string {
  return node.textBetween(0, node.content.size, "\n", "\n");
}

/** 字数：去除所有空白后的字符数（中文按字计）。 */
export function countWords(text: string): number {
  return Array.from(text.replace(/\s/g, "")).length;
}

/** 生成保存快照。 */
export function snapshotOf(node: Node): EditorSnapshot {
  const plainText = plainTextOf(node);
  return {
    bodyJson: JSON.stringify(node.toJSON()),
    plainText,
    wordCount: countWords(plainText),
  };
}
