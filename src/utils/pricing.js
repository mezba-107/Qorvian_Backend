// Normalises price / oldPrice / discount so the admin can enter the two prices
// in either order. The higher one is always the regular (old) price, the lower
// one is the selling price, and the discount % is always calculated from them.
function normalizePricing(data) {
  if (!data || typeof data !== "object") return data;
  const hasPrice = data.price !== undefined && data.price !== null && data.price !== "";
  const hasOld = data.oldPrice !== undefined && data.oldPrice !== null && data.oldPrice !== "";
  if (!hasPrice && !hasOld) return data;

  let price = hasPrice ? Number(data.price) : NaN;
  let oldPrice = hasOld ? Number(data.oldPrice) : NaN;

  if (Number.isFinite(price) && Number.isFinite(oldPrice) && oldPrice > 0) {
    if (oldPrice < price) [price, oldPrice] = [oldPrice, price];
    if (oldPrice > price) {
      data.price = price;
      data.oldPrice = oldPrice;
      data.discount = Math.round(((oldPrice - price) / oldPrice) * 100);
      return data;
    }
  }
  // No real sale: clear the sale fields.
  if (hasOld || data.oldPrice === null) {
    data.oldPrice = null;
    data.discount = 0;
  }
  return data;
}

module.exports = { normalizePricing };
