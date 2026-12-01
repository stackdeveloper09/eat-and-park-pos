import { resolveVendorId } from "./guards";

export function partitionBillsByVendor(bills, vendorIds) {
  const linked = [];
  const unlinked = [];

  bills.forEach((bill) => {
    const vendorId = resolveVendorId(bill.vendorName, vendorIds);
    if (vendorId) linked.push({ ...bill, vendorId });
    else unlinked.push(bill);
  });

  return { linked, unlinked };
}
