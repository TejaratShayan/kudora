import { afterAll, beforeEach } from 'vitest';

import { closeDb, truncateAll } from './db.js';

/**
 * Every test starts from an empty database.
 *
 * `beforeEach` rather than `afterEach` so a failing test leaves its rows behind for
 * inspection, and so a crashed run cannot poison the next one.
 */
beforeEach(async () => {
  await truncateAll();
});

afterAll(async () => {
  await closeDb();
});
