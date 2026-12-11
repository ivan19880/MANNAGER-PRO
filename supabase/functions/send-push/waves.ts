// At most 15 claims per invocation; starts are staggered in groups of five.
// Network requests may complete in a different order. No delay for one test.
export function waveDelay(index: number): number {
  return Math.floor(index / 5) * 5000
}
export async function dispatchInWaves<T,R>(items: readonly T[], send: (item:T) => Promise<R>, pause: (ms:number)=>Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  return await Promise.allSettled(items.map(async (item, index) => {
    const delay = waveDelay(index)
    if (delay) await pause(delay)
    return await send(item)
  }))
}
