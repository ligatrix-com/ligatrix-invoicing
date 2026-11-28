// A small seeded generator (mulberry32) for the property tests. The seed is
// printed when a property fails, and INVOICING_SEED replays that exact run.

export function seedFromEnv(fallback) {
  const value = process.env.INVOICING_SEED;
  return value === undefined ? fallback : Number(value) >>> 0;
}

export function generator(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  return { next, int, pick };
}

/** Run `check` `runs` times with values drawn from one seed; name the seed on failure. */
export function forAll(seed, runs, draw, check) {
  const rand = generator(seed);
  for (let i = 0; i < runs; i += 1) {
    const value = draw(rand);
    try {
      check(value);
    } catch (error) {
      error.message = `${error.message}\n  failed on run ${i + 1} of seed ${seed}; replay with INVOICING_SEED=${seed}`;
      throw error;
    }
  }
}
