/** Cắt mô tả cho thẻ meta: gộp khoảng trắng, dừng ở ranh giới từ, tối đa `max` ký tự. */
export function metaDescription(text: string, max = 160): string | undefined {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return undefined;
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
