import PostHog from 'posthog-react-native';
import Constants from 'expo-constants';

// Read the project token optionally from app.config.js extras and never construct PostHog
// with a placeholder token when POSTHOG_PROJECT_TOKEN is unset.
const token = String(Constants.expoConfig?.extra?.posthogProjectToken || '').trim() || undefined;
const host = String(Constants.expoConfig?.extra?.posthogHost || '').trim() || undefined;

if (!token && __DEV__) {
  console.error(
    'POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_PROJECT_TOKEN is configured'
  );
}

// PostHog client for the app. null when POSTHOG_PROJECT_TOKEN is unset, so call sites use `posthog?.capture(...)`.
export const posthog = token
  ? new PostHog(token, {
      host,
      captureAppLifecycleEvents: true,
      // Native PostHog log capture: only lines emitted through posthog.logger are exported.
      logs: {
        serviceName: 'grafikpracyapp',
        serviceVersion: Constants.expoConfig?.version,
        environment: __DEV__ ? 'development' : 'production'
      },
      // Global error handling: uncaught JS exceptions and unhandled promise rejections
      errorTracking: {
        autocapture: {
          uncaughtExceptions: true,
          unhandledRejections: true,
          console: ['error', 'warn']
        }
      }
    })
  : null;

if (posthog && __DEV__) {
  posthog.debug(true);
}
