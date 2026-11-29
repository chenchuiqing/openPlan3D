<script>
  import '../app.css';
  import { initializeLocale, restoreLocalePreference } from '$lib/i18n';
  import { browser } from '$app/env';
  import { onMount } from 'svelte';
  import * as env from '$app/env/public';
  import { themePreference } from '$lib/stores/theme';
  import DeploymentNotice from '$lib/components/DeploymentNotice.svelte';
  // Self-hosted instances and browser tests can run without sending analytics.
  onMount(() => { if (window.location.pathname !== '/render-lab' && env.PUBLIC_ENABLE_ANALYTICS !== 'false') void import('$lib/firebase'); });

  let { children, data } = $props();

  // The server already rendered this locale, so the first client render agrees with the HTML.
  // The route data is read once on purpose: a full load is the only thing that can change it.
  // svelte-ignore state_referenced_locally
  initializeLocale(data.locale);
  // A choice stored by an earlier visit (including localStorage-only clients) wins after hydration.
  onMount(restoreLocalePreference);
</script>

{@render children()}
<DeploymentNotice />
