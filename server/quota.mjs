// Counts what each visitor used in the current window. One fixed window for everyone keeps the list short.
export function createQuota({ limit, windowMs }) {
  const used = new Map(); // visitor -> amount
  let endsAt = 0;
  // Adds `amount` and says whether the visitor is still within the limit. A refused amount is not counted.
  return function take(visitor, amount = 1, now = Date.now()) {
    if (now >= endsAt) {
      used.clear();
      endsAt = now + windowMs;
    }
    const total = (used.get(visitor) || 0) + amount;
    if (total > limit) return false;
    used.set(visitor, total);
    return true;
  };
}
