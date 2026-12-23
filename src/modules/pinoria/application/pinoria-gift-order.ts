// UUID tails supply independent randomness. Keep arithmetic within signed int64.
// Only fixed SQL identifiers are interpolated. Visit IDs are always bound parameters.
function tail(column: string): string {
  return "(" + Array.from({length:7}, (_, n) =>
    "(instr('0123456789abcdef',substr(lower(" + column + "),-" + (n+1) + ",1))-1)*" + 16**n
  ).join("+") + ")";
}

// Keep the admission trigger in 0244 in sync with this ordering.
export function giftOrder(item: "i.id" | "item_id", visit: "(SELECT seed FROM gift_seed)" | "NEW.visit_id"): string {
  return "((" + tail(item) + "+1)*((" + tail(visit) + "*1000003)%2147483646+1))%2147483647," + item;
}
