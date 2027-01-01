export function claimPreparationOrderNotice(seenTicketIds, role, data) {
  if (
    !(seenTicketIds instanceof Set) ||
    !["barista", "kitchen"].includes(role) ||
    data?.page !== "orders" ||
    !data.preparation_order_id
  ) {
    return null;
  }

  const ticketId = String(data.preparation_order_id);
  if (seenTicketIds.has(ticketId)) return null;
  seenTicketIds.add(ticketId);
  return ticketId;
}
