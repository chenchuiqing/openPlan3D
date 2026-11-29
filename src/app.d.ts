// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** Language negotiated from the locale cookie or Accept-Language, set in hooks.server.ts. */
			locale: import('$lib/i18n/negotiation').Locale;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
