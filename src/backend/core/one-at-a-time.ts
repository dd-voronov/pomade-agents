/** `work`, run once at a time for each id: a call made while one for the same id runs gets that one's answer. */
export function oneAtATime<T>(work: (id: string) => Promise<T>): (id: string) => Promise<T> {
  const running = new Map<string, Promise<T>>();
  return (id) => {
    const now = running.get(id);
    if (now !== undefined) return now;
    const answer = work(id).finally(() => running.delete(id));
    running.set(id, answer);
    return answer;
  };
}
