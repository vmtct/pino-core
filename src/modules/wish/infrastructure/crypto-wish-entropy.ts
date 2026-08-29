import type { WishEntropy } from "../domain/wish-types";

const UINT32_RANGE = 0x1_0000_0000;

export class CryptoWishEntropy implements WishEntropy {
  next(): number {
    const value = new Uint32Array(1);
    crypto.getRandomValues(value);
    return (value[0] ?? 0) / UINT32_RANGE;
  }
}
