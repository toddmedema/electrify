/** Keep live play and a second run warm. Any evicted trajectory rebuilds from its record. */
export class SeedProjections<T> {
  private active?: { seed: number; value: T };
  private previous?: { seed: number; value: T };

  constructor(private readonly create: (seed: number) => T) {}

  forSeed(seed: number): T {
    if (this.active?.seed !== seed) {
      const next =
        this.previous?.seed === seed
          ? this.previous
          : { seed, value: this.create(seed) };
      this.previous = this.active;
      this.active = next;
    }
    return this.active.value;
  }

  clear() {
    this.active = this.previous = undefined;
  }
}
