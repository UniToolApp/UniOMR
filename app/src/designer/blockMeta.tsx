import { Grid3x3, Hash, Layers, QrCode, Stamp, TextCursorInput, Type } from "lucide-react";
import type { Block, BlockType } from "@/lib/types";
import type { TKey } from "@/lib/i18n";

export const BLOCK_ICON: Record<BlockType, typeof Grid3x3> = {
  answers: Grid3x3,
  id_grid: Hash,
  info_field: TextCursorInput,
  qr: QrCode,
  text: Type,
  version_grid: Layers,
  stamp: Stamp,
};

export const blockTypeLabel = (t: BlockType) => `des.block.${t}` as TKey;

export function blockTitle(b: Block, t: (k: TKey) => string): string {
  if (b.type === "info_field") return t(`des.block.info_field`) + " · " + (b.label || b.key.replace("_", " "));
  if (b.type === "answers") return `${t("des.block.answers")} ${b.question_start}–${b.question_start + b.question_count - 1}`;
  if (b.type === "id_grid") return t(`des.kind.${b.kind}` as TKey);
  if (b.type === "stamp") return b.label || t(`des.stamp.${b.kind}` as TKey);
  return t(blockTypeLabel(b.type));
}

/** Whether the block's width/height are user-resizable (others are derived). */
export const isResizable = (b: Block) => b.type === "info_field" || b.type === "text" || b.type === "stamp";
