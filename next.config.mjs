/** @type {import('next').NextConfig} */
const nextConfig = {
  // Emit .next/standalone (a self-contained server with only the traced
  // node_modules) so the Docker image carries the app, not the toolchain.
  output: 'standalone',
  experimental: {
    // libsql loads its native binding with a dynamic require
    // (`@libsql/<platform>-<arch>`), which file tracing cannot follow, so the
    // standalone server would start and then crash on its first query.
    // Include every binding that npm installed for the build platform.
    outputFileTracingIncludes: {
      '/**': ['./node_modules/@libsql/**/*', './node_modules/libsql/**/*'],
    },
  },

  // Backend migration: paths listed in MIGRATED_API_PATHS are served by the
  // Fastify API instead of the route handlers in app/api. Off unless
  // API_PROXY_URL is set, so production behaves exactly as before. `beforeFiles`
  // is what lets a rewrite win over the existing handler. Middleware still runs
  // first, so the session and role checks apply to proxied paths too.
  async rewrites() {
    const target = (process.env.API_PROXY_URL || '').trim().replace(/\/+$/, '');
    if (!target) return [];
    const migrated = [
      '/api/health',
      '/api/auth/login',
      '/api/auth/logout',
      '/api/auth/refresh',
      '/api/auth/password',
      '/api/auth/set-password',
      '/api/auth/google/start',
      '/api/auth/google/callback',
      '/api/holidays',
      '/api/holidays/:id',
      '/api/skills',
      '/api/skills/:id',
      '/api/skills/resources/:id',
      // Numeric ids only: /api/clients/export stays in this app (CL-Q4) and
      // would otherwise match /api/clients/:id.
      '/api/clients',
      '/api/clients/:id(\\d+)',
      // Numeric ids only, for the same reason: /api/projects/export stays here.
      '/api/projects',
      '/api/projects/:id(\\d+)',
      '/api/projects/:id(\\d+)/timesheet',
    ];
    return {
      beforeFiles: migrated.map((source) => ({
        source,
        // A pattern such as (\\d+) belongs to the match, not to the URL sent on.
        destination: `${target}${source.replace(/\([^)]*\)/g, '')}`,
      })),
    };
  },
};

export default nextConfig;
