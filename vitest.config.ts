import { defineConfig } from 'vitest/config';

// Each workspace runs as its own Vitest project; names come from each package.json.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*'],
  },
});
