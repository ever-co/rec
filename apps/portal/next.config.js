//@ts-check
const { join } = require('path');
// @sentry/nextjs 10 (the first Sentry line whose peer range accepts Next 16) moved the build
// wrapper to its own entry point; importing it from '@sentry/nextjs' is deprecated there.
const { withSentryConfig } = require('@sentry/nextjs/config');

if (
  process.env.LD_LIBRARY_PATH == null ||
  !process.env.LD_LIBRARY_PATH.includes(
    `${process.env.PWD}/node_modules/canvas/build/Release:`,
  )
) {
  process.env.LD_LIBRARY_PATH = `${
    process.env.PWD
  }/node_modules/canvas/build/Release:${process.env.LD_LIBRARY_PATH || ''}`;
}

/**
 * @type any
 */
const OUTPUT = process.env.NEXT_BUILD_OUTPUT;

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: ['standalone', 'export'].includes(OUTPUT) ? OUTPUT : undefined,
  sassOptions: {
    includePaths: [join(__dirname, 'styles')],
  },
  images: {
    // Next 16 deprecated `images.domains`; remotePatterns is the supported form and allows
    // exactly the same two hosts over https.
    remotePatterns: [
      { protocol: 'https', hostname: 'storage.googleapis.com' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
    ],
  },
  async redirects() {
    return [
      {
        source: '/',
        destination: '/media/images',
        permanent: false,
      },
    ];
  },

  async rewrites() {
    return {
      //Load fonts from API
      afterFiles: [
        {
          source: '/fonts/:path*',
          destination: 'https://api.rec.so/fonts/:path*',
        },
      ],
      // Next takes the folder `app/` (services, store) for an App Router and answers unknown
      // addresses with its own page. This keeps `pages/404.tsx`, which leads back to the home page.
      fallback: [{ source: '/:path*', destination: '/404' }],
    };
  },
};

const sentryWebpackPluginOptions = {
  silent: true,
};

module.exports = withSentryConfig(nextConfig, sentryWebpackPluginOptions);
