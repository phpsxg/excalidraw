export function serializePoll(task: () => Promise<void>) {
  let inFlight = false;
  return async () => {
    if (inFlight) {
      return;
    }
    inFlight = true;
    try {
      await task();
    } finally {
      inFlight = false;
    }
  };
}
