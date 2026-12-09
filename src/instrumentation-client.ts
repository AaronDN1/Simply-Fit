import { captureBrowserPageview, subscribeToAnalyticsChoice, syncBrowserAnalytics } from "@/lib/analytics-browser";

void syncBrowserAnalytics();
subscribeToAnalyticsChoice(() => void syncBrowserAnalytics());

export function onRouterTransitionStart(url: string) {
  captureBrowserPageview(url);
}
