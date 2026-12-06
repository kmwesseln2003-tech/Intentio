// Every .gpx in the repo's courses/ folder (and its sub-folders), with the folder it's filed in.
import fs from 'node:fs';
import { folderFor } from '../js/repo-courses.js';

export function libraryFiles() {
  return fs.readdirSync('courses', { recursive: true })
    .filter((n) => n.endsWith('.gpx'))
    .map((n) => ({ path: `courses/${n}`, name: n, folder: folderFor(`courses/${n}`) }));
}
