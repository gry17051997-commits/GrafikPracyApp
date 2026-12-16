// Extends app.json (passed in as `config`) with the PostHog settings read from the environment.
module.exports = ({config}) => ({
  ...config,
  extra: {
    ...config.extra,
    posthogProjectToken: process.env.POSTHOG_PROJECT_TOKEN,
    posthogHost: process.env.POSTHOG_HOST
  }
});
