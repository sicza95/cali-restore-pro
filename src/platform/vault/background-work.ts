let activeGestures = 0;

/** Foreground writes can finish while scheduled vault reads and retries wait for input to end. */
export function deferVaultBackgroundWork() {
  activeGestures++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeGestures--;
  };
}

export function vaultBackgroundWorkDeferred() {
  return activeGestures > 0;
}
