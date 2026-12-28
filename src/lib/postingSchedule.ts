/**
 * Exact daily posting schedule per page (10 posts per page, 4 pages = 40 steps).
 * Page 1 (List A, 1–10) & Page 3 (List B, 21–30) share schedule A.
 * Page 2 (List A, 11–20) & Page 4 (List B, 31–40) share schedule B.
 */
export const PAGE_1_AND_3_TIMES: readonly string[] = [
  '1:00',
  '4:00',
  '6:00',
  '8:00',
  '11:00',
  '14:00',
  '15:00',
  '18:00',
  '21:00',
  '22:00',
];

export const PAGE_2_AND_4_TIMES: readonly string[] = [
  '2:00',
  '3:00',
  '7:00',
  '9:00',
  '10:00',
  '13:00',
  '16:00',
  '17:00',
  '20:00',
  '23:00',
];

/**
 * Returns the scheduled posting time text (e.g. "1:00") for a post inside its list.
 * `indexInList` is 0-based (0..9 = first page of the list, 10..19 = second page).
 */
export function getPostingTimeForListIndex(indexInList: number): string | null {
  if (!Number.isInteger(indexInList) || indexInList < 0) return null;
  if (indexInList < 10) return PAGE_1_AND_3_TIMES[indexInList] ?? null;
  if (indexInList < 20) return PAGE_2_AND_4_TIMES[indexInList - 10] ?? null;
  return null;
}

/**
 * Returns the scheduled posting time text for a 1-based global slot (1..40).
 */
export function getPostingTimeForSlot(slot: number, listLength = 20): string | null {
  if (!Number.isInteger(slot) || slot < 1 || !Number.isInteger(listLength) || listLength < 1) {
    return null;
  }
  const indexInList = slot <= listLength ? slot - 1 : slot - listLength - 1;
  return getPostingTimeForListIndex(indexInList);
}
