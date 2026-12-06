// Course library: GPX files committed to the repo's courses/ folder, served by
// GitHub Pages next to the app. The folder is listed through GitHub's public API.
import { parseGpx, buildCourse } from './course.js?v=1796527994';
import { saveCourse, getCourse } from './rides.js?v=1796527994';

// Bump the prefix when the processed-course format changes, so cached copies are rebuilt.
export const repoCourseId = (item) => `repo2-${item.sha}`;

export const REPO = { owner: 'kmwesseln2003-tech', repo: 'Intentio', branch: 'claude/project-thread-y0i9rb' };
const LIST_KEY = 'intentio.repoCourses';

// [{ name, file, sha }] — cached for 10 minutes to stay well under GitHub's rate limit.
export async function listRepoCourses({ force = false } = {}) {
  try {
    const cached = JSON.parse(localStorage.getItem(LIST_KEY) || 'null');
    if (!force && cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.items;
  } catch { /* ignore */ }
  const url = `https://api.github.com/repos/${REPO.owner}/${REPO.repo}/contents/courses?ref=${encodeURIComponent(REPO.branch)}`;
  const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`GitHub said ${res.status}`);
  const items = (await res.json())
    .filter((f) => f.type === 'file' && /\.gpx$/i.test(f.name))
    .map((f) => ({ name: f.name.replace(/\.gpx$/i, ''), file: f.path, sha: f.sha }));
  localStorage.setItem(LIST_KEY, JSON.stringify({ at: Date.now(), items }));
  return items;
}

// Load (and cache by file version) the processed course for a library entry.
export async function loadRepoCourse(item) {
  const id = repoCourseId(item);
  const cached = await getCourse(id).catch(() => null);
  if (cached) return cached;
  const res = await fetch(`${item.file.split('/').map(encodeURIComponent).join('/')}`);
  if (!res.ok) throw new Error(`Couldn't download ${item.file} (${res.status})`);
  const parsed = parseGpx(await res.text());
  if (parsed.name === 'Imported course') parsed.name = item.name;
  const course = { ...buildCourse(parsed), id, addedAt: 0, repo: true, file: item.file };
  await saveCourse(course);
  return course;
}
