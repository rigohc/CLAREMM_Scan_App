let active = 0;

export function releaseWorkPending() {
  return active > 0;
}

export async function protectReleaseWork(task) {
  active++;
  try { return await task(); }
  finally { active--; }
}
