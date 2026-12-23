export const MAX_MENU_TABLE_NUMBER = 100;

export function getMenuTableNumber(search) {
  const rawTable = new URLSearchParams(search).get("table");
  if (!rawTable || !/^\d+$/.test(rawTable)) return null;

  const table = Number(rawTable);
  return Number.isSafeInteger(table) && table >= 1 && table <= MAX_MENU_TABLE_NUMBER ? table : null;
}

export function buildMenuOrderPath(table) {
  const params = new URLSearchParams();
  if (Number.isSafeInteger(table) && table >= 1 && table <= MAX_MENU_TABLE_NUMBER) {
    params.set("table", String(table));
  }
  params.set("tableView", "order");
  return `/?${params.toString()}`;
}

export function buildTableMenuUrl(baseUrl, table) {
  const url = new URL("/menu", baseUrl);
  url.searchParams.set("table", String(table));
  return url.toString();
}
