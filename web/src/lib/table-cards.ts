/** Column names by column index; a head cell that spans several columns names none of them. */
export function cellLabels(head: { text: string; span: number }[]): string[] {
  return head.flatMap(th => Array.from({ length: th.span }, () => (th.span > 1 ? '' : th.text.trim())));
}
